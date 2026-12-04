const express = require('express');
const { body, validationResult } = require('express-validator');
const Scheme = require('../models/Scheme');
const Application = require('../models/Application');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();

// List all schemes (public-ish, but we protect for consistency)
router.get('/', protect, async (req, res) => {
  const schemes = await Scheme.find().sort({ deadline: 1 });
  res.json(schemes);
});

// Get single scheme
router.get('/:id', protect, async (req, res) => {
  const scheme = await Scheme.findById(req.params.id);
  if (!scheme) return res.status(404).json({ message: 'Scheme not found' });
  res.json(scheme);
});

// Citizen apply to scheme
router.post(
  '/:id/apply',
  protect,
  authorize('citizen'),
  [
    body('panchayat').isIn(['alpha', 'beta', 'gamma']).withMessage('Valid panchayat required'),
    body('note').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const scheme = await Scheme.findById(req.params.id);
    if (!scheme) return res.status(404).json({ message: 'Scheme not found' });
    if (scheme.deadline < new Date()) {
      return res.status(400).json({ message: 'Applications closed for this scheme' });
    }

    const existing = await Application.findOne({ scheme: scheme._id, citizen: req.user._id });
    if (existing) return res.status(400).json({ message: 'You already applied to this scheme' });

    const count = await Application.countDocuments();
    const appId = `APP-${String(count + 1).padStart(3, '0')}`;
    const now = new Date();

    const app = await Application.create({
      appId,
      scheme: scheme._id,
      citizen: req.user._id,
      panchayat: req.body.panchayat,
      status: 'Submitted',
      note: req.body.note || '',
      filedAt: now,
      log: [
        {
          date: now,
          text: `Applied by ${req.user.name}${req.body.note ? ` (note: ${req.body.note})` : ''}`,
        },
      ],
    });

    const populated = await Application.findById(app._id)
      .populate('scheme')
      .populate('citizen', 'name email phone')
      .populate('handledBy', 'name email');

    res.status(201).json(populated);
  }
);

// My applications (citizen)
router.get('/applications/mine', protect, authorize('citizen'), async (req, res) => {
  const apps = await Application.find({ citizen: req.user._id })
    .populate('scheme')
    .populate('handledBy', 'name email')
    .sort({ filedAt: -1 });
  res.json(apps);
});

// Clerk: applications for my panchayat
router.get('/applications/panchayat', protect, authorize('pio', 'nodal', 'faa'), async (req, res) => {
  const apps = await Application.find({ panchayat: req.user.panchayat })
    .populate('scheme')
    .populate('citizen', 'name email phone')
    .populate('handledBy', 'name email')
    .sort({ filedAt: -1 });
  res.json(apps);
});

// Clerk: update application status
router.patch(
  '/applications/:id/status',
  protect,
  authorize('pio'),
  [
    body('status').isIn(['Under review', 'Approved', 'Rejected']).withMessage('Invalid status'),
    body('remark').optional().trim(),
  ],
  async (req, res) => {
    const app = await Application.findById(req.params.id);
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.panchayat !== req.user.panchayat) {
      return res.status(403).json({ message: 'Not your panchayat' });
    }

    const allowed = {
      Submitted: ['Under review', 'Approved', 'Rejected'],
      'Under review': ['Under review', 'Approved', 'Rejected'],
      'Payment requested': ['Rejected'],
    };
    if (!(allowed[app.status] || []).includes(req.body.status)) {
      return res.status(400).json({ message: `Cannot change from ${app.status} to ${req.body.status}` });
    }

    app.status = req.body.status;
    const remark = req.body.remark ? `: ${req.body.remark}` : '';
    app.log.push({
      date: new Date(),
      text: `Status changed to ${req.body.status} by ${req.user.name}${remark}`,
    });
    await app.save();

    const populated = await Application.findById(app._id)
      .populate('scheme')
      .populate('citizen', 'name email phone')
      .populate('handledBy', 'name email');
    res.json(populated);
  }
);

// Clerk: request payment
router.post(
  '/applications/:id/request-payment',
  protect,
  authorize('pio'),
  [
    body('amount').isFloat({ min: 1 }).withMessage('Amount required'),
    body('reason').trim().notEmpty().withMessage('Reason required'),
    body('days').isInt({ min: 1 }).withMessage('Days required'),
  ],
  async (req, res) => {
    const app = await Application.findById(req.params.id);
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.panchayat !== req.user.panchayat) {
      return res.status(403).json({ message: 'Not your panchayat' });
    }
    if (!['Submitted', 'Under review'].includes(app.status)) {
      return res.status(400).json({ message: 'Cannot request payment in current status' });
    }

    const now = new Date();
    const days = parseInt(req.body.days, 10);
    app.payment = {
      amount: Math.round(Number(req.body.amount)),
      reason: req.body.reason,
      requestedAt: now,
      dueAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
      paid: false,
    };
    app.status = 'Payment requested';
    app.log.push({
      date: now,
      text: `Payment of ₹${app.payment.amount} requested by ${req.user.name} (${req.body.reason}). Pay by ${app.payment.dueAt.toLocaleDateString('en-IN')}`,
    });
    await app.save();

    const populated = await Application.findById(app._id)
      .populate('scheme')
      .populate('citizen', 'name email phone')
      .populate('handledBy', 'name email');
    res.json(populated);
  }
);

// Citizen: pay (demo)
router.post(
  '/applications/:id/pay',
  protect,
  authorize('citizen'),
  [body('method').isIn(['UPI', 'Debit card', 'Net banking']).withMessage('Valid method required')],
  async (req, res) => {
    const app = await Application.findById(req.params.id);
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.citizen.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your application' });
    }
    if (app.status !== 'Payment requested' || !app.payment || app.payment.paid) {
      return res.status(400).json({ message: 'No pending payment' });
    }

    const now = new Date();
    const txn = `TXN-${Date.now().toString().slice(-6)}`;
    app.payment.paid = true;
    app.payment.paidAt = now;
    app.payment.method = req.body.method;
    app.payment.txnId = txn;
    app.status = 'Payment received';
    app.log.push({
      date: now,
      text: `Payment of ₹${app.payment.amount} paid by ${req.user.name} via ${req.body.method} (${txn})`,
    });
    await app.save();

    const populated = await Application.findById(app._id)
      .populate('scheme')
      .populate('citizen', 'name email phone')
      .populate('handledBy', 'name email');
    res.json(populated);
  }
);

// Clerk: complete after payment
router.post(
  '/applications/:id/complete',
  protect,
  authorize('pio'),
  [body('reply').trim().notEmpty().withMessage('Reply required')],
  async (req, res) => {
    const app = await Application.findById(req.params.id);
    if (!app) return res.status(404).json({ message: 'Application not found' });
    if (app.panchayat !== req.user.panchayat) {
      return res.status(403).json({ message: 'Not your panchayat' });
    }
    if (app.status !== 'Payment received') {
      return res.status(400).json({ message: 'Payment must be received first' });
    }

    const count = await Application.countDocuments({ status: 'Approved' });
    const ref = `SAN-${String(count + 1).padStart(3, '0')}`;
    const now = new Date();

    app.status = 'Approved';
    app.reply = req.body.reply;
    app.sanctionRef = ref;
    app.handledBy = req.user._id;
    app.log.push({
      date: now,
      text: `Request completed by ${req.user.name}. Sanction ref ${ref}. Reply: ${req.body.reply}`,
    });
    await app.save();

    const populated = await Application.findById(app._id)
      .populate('scheme')
      .populate('citizen', 'name email phone')
      .populate('handledBy', 'name email');
    res.json(populated);
  }
);

module.exports = router;
