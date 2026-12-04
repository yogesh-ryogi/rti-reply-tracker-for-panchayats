const express = require('express');
const { body, validationResult } = require('express-validator');
const RTIRequest = require('../models/RTIRequest');
const { protect, authorize } = require('../middleware/auth');

const router = express.Router();

const DAY = 24 * 60 * 60 * 1000;
const PANCHAYATS = {
  alpha: 'Alpha Gram Panchayat',
  beta: 'Beta Gram Panchayat',
  gamma: 'Gamma Gram Panchayat',
};

async function nextRequestId() {
  const last = await RTIRequest.findOne().sort({ requestId: -1 }).select('requestId');
  if (!last) return 'RTI-001';
  const num = parseInt(last.requestId.split('-')[1], 10) + 1;
  return `RTI-${String(num).padStart(3, '0')}`;
}

function populate(q) {
  return q
    .populate('citizen', 'name email phone')
    .populate('repliedBy', 'name email role')
    .populate('firstAppeal.decidedBy', 'name email role');
}

// ─── Citizen: file new RTI ───────────────────────────────────────────────────
router.post(
  '/',
  protect,
  authorize('citizen'),
  [
    body('panchayat').isIn(['alpha', 'beta', 'gamma']).withMessage('Valid panchayat required'),
    body('subject').trim().notEmpty().withMessage('Subject is required'),
    body('route').optional().isIn(['A', 'B']),
    body('description').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { panchayat, subject, description = '', route = 'B' } = req.body;
    const requestId = await nextRequestId();
    const now = new Date();

    const doc = {
      requestId,
      panchayat,
      citizen: req.user._id,
      subject,
      description,
      route,
      filedAt: now,
      log: [
        {
          date: now,
          actor: req.user.name,
          action: 'submit',
          text: `Citizen filed RTI via Route ${route}${route === 'A' ? ' (Direct to PIO)' : ' (Via Nodal Officer)'}`,
        },
      ],
    };

    if (route === 'A') {
      doc.status = 'with_pio';
      doc.currentHolder = 'pio';
      doc.dueAt = new Date(now.getTime() + 30 * DAY);
    } else {
      doc.status = 'with_nodal';
      doc.currentHolder = 'nodal';
      doc.nodalDueAt = new Date(now.getTime() + 2 * DAY);
    }

    const rti = await RTIRequest.create(doc);
    const populated = await populate(RTIRequest.findById(rti._id));
    res.status(201).json(populated);
  }
);

// ─── List requests (role-aware) ──────────────────────────────────────────────
router.get('/', protect, async (req, res) => {
  let filter = {};
  if (req.user.role === 'citizen') {
    filter.citizen = req.user._id;
  } else if (['nodal', 'pio', 'faa'].includes(req.user.role)) {
    filter.panchayat = req.user.panchayat;
  }

  const requests = await populate(RTIRequest.find(filter).sort({ filedAt: -1 }));
  res.json(requests);
});

// ─── Stats (must be before /:id) ─────────────────────────────────────────────
router.get('/stats/summary', protect, async (req, res) => {
  let filter = {};
  if (req.user.role === 'citizen') filter.citizen = req.user._id;
  else if (['nodal', 'pio', 'faa'].includes(req.user.role)) filter.panchayat = req.user.panchayat;

  const all = await RTIRequest.find(filter);
  const openStatuses = ['submitted', 'with_nodal', 'with_pio', 'under_process', 'transferred', 'first_appeal', 'appeal_hearing'];
  const open = all.filter((r) => openStatuses.includes(r.status));
  const overdue = open.filter((r) => {
    if (!r.dueAt) return false;
    return Math.ceil((r.dueAt - Date.now()) / DAY) < 0;
  }).length;
  const withNodal = all.filter((r) => r.status === 'with_nodal').length;
  const withPio = all.filter((r) => ['with_pio', 'under_process'].includes(r.status)).length;
  const appeals = all.filter((r) => ['first_appeal', 'appeal_hearing'].includes(r.status)).length;
  const closed = all.length - open.length;

  res.json({ total: all.length, open: open.length, overdue, withNodal, withPio, appeals, closed });
});

// ─── Single request ──────────────────────────────────────────────────────────
router.get('/:id', protect, async (req, res) => {
  const rti = await populate(RTIRequest.findById(req.params.id));
  if (!rti) return res.status(404).json({ message: 'Request not found' });

  if (req.user.role === 'citizen' && rti.citizen._id.toString() !== req.user._id.toString()) {
    return res.status(403).json({ message: 'Not authorized' });
  }
  if (['nodal', 'pio', 'faa'].includes(req.user.role) && rti.panchayat !== req.user.panchayat) {
    return res.status(403).json({ message: 'Not authorized for this panchayat' });
  }

  res.json(rti);
});

// ─── Nodal: forward to PIO ───────────────────────────────────────────────────
router.post('/:id/nodal/forward', protect, authorize('nodal'), async (req, res) => {
  const rti = await RTIRequest.findById(req.params.id);
  if (!rti) return res.status(404).json({ message: 'Request not found' });
  if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
  if (rti.status !== 'with_nodal') return res.status(400).json({ message: 'Not with Nodal Officer' });

  const now = new Date();
  rti.status = 'with_pio';
  rti.currentHolder = 'pio';
  rti.dueAt = new Date(now.getTime() + 30 * DAY);
  rti.log.push({
    date: now,
    actor: req.user.name,
    action: 'forward_to_pio',
    text: 'Nodal Officer forwarded request to PIO',
  });
  await rti.save();
  res.json(await populate(RTIRequest.findById(rti._id)));
});

// ─── Nodal: transfer to other PA ─────────────────────────────────────────────
router.post(
  '/:id/nodal/transfer',
  protect,
  authorize('nodal'),
  [
    body('toPanchayat').isIn(['alpha', 'beta', 'gamma']).withMessage('Valid target panchayat required'),
    body('reason').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!['with_nodal', 'with_pio', 'under_process'].includes(rti.status)) {
      return res.status(400).json({ message: 'Cannot transfer in current status' });
    }
    if (req.body.toPanchayat === rti.panchayat) {
      return res.status(400).json({ message: 'Already in this panchayat' });
    }

    const now = new Date();
    rti.transferHistory.push({
      date: now,
      fromRole: 'nodal',
      toRole: 'nodal',
      toPanchayat: req.body.toPanchayat,
      reason: req.body.reason || 'Transferred to other Public Authority',
      by: req.user._id,
    });
    rti.panchayat = req.body.toPanchayat;
    rti.status = 'with_nodal';
    rti.currentHolder = 'nodal';
    rti.nodalDueAt = new Date(now.getTime() + 2 * DAY);
    rti.dueAt = undefined;
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'transfer_pa',
      text: `Transferred to ${PANCHAYATS[req.body.toPanchayat]}${req.body.reason ? ': ' + req.body.reason : ''}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── Nodal: return to applicant ──────────────────────────────────────────────
router.post(
  '/:id/nodal/return',
  protect,
  authorize('nodal'),
  [body('reason').trim().notEmpty().withMessage('Reason required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (rti.status !== 'with_nodal') return res.status(400).json({ message: 'Not with Nodal Officer' });

    const now = new Date();
    rti.status = 'returned_to_applicant';
    rti.currentHolder = 'citizen';
    rti.solvedAt = now;
    rti.reply = req.body.reason;
    rti.replyType = 'reject';
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'return_applicant',
      text: `Returned to applicant: ${req.body.reason}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── Nodal: forward First Appeal to FAA ──────────────────────────────────────
router.post('/:id/nodal/forward-appeal', protect, authorize('nodal'), async (req, res) => {
  const rti = await RTIRequest.findById(req.params.id);
  if (!rti) return res.status(404).json({ message: 'Request not found' });
  if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
  if (rti.status !== 'first_appeal' || !rti.firstAppeal || rti.firstAppeal.status !== 'pending') {
    return res.status(400).json({ message: 'No pending first appeal to forward' });
  }

  const now = new Date();
  rti.currentHolder = 'faa';
  rti.firstAppeal.status = 'hearing';
  rti.status = 'appeal_hearing';
  rti.log.push({
    date: now,
    actor: req.user.name,
    action: 'forward_appeal',
    text: 'Nodal Officer forwarded First Appeal to First Appellate Authority (FAA)',
  });
  await rti.save();
  res.json(await populate(RTIRequest.findById(rti._id)));
});

// ─── PIO: under process ──────────────────────────────────────────────────────
router.post(
  '/:id/pio/under-process',
  protect,
  authorize('pio'),
  [
    body('reason').isIn(['third_party', 'additional_payment', 'under_process', 'inspection', 'supporting_docs']),
    body('note').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!['with_pio', 'under_process'].includes(rti.status)) {
      return res.status(400).json({ message: 'Request not with PIO' });
    }

    const labels = {
      third_party: 'Third party information involved',
      additional_payment: 'Additional payment required',
      under_process: 'Request under process',
      inspection: 'Inspection of document',
      supporting_docs: 'Supporting documents required from applicant',
    };

    const now = new Date();
    rti.status = 'under_process';
    rti.currentHolder = 'pio';
    rti.underProcessReason = req.body.reason;
    rti.underProcessNote = req.body.note || '';
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'under_process',
      text: `Marked under process: ${labels[req.body.reason]}${req.body.note ? ' — ' + req.body.note : ''}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── PIO: transfer ───────────────────────────────────────────────────────────
router.post(
  '/:id/pio/transfer',
  protect,
  authorize('pio'),
  [
    body('type').isIn(['other_pio', 'other_pa', 'return_nodal']),
    body('toPanchayat').optional().isIn(['alpha', 'beta', 'gamma']),
    body('reason').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!['with_pio', 'under_process'].includes(rti.status)) {
      return res.status(400).json({ message: 'Request not with PIO' });
    }

    const now = new Date();
    const { type, toPanchayat, reason } = req.body;

    if (type === 'return_nodal') {
      rti.status = 'with_nodal';
      rti.currentHolder = 'nodal';
      rti.nodalDueAt = new Date(now.getTime() + 2 * DAY);
      rti.underProcessReason = '';
      rti.underProcessNote = '';
      rti.transferHistory.push({
        date: now,
        fromRole: 'pio',
        toRole: 'nodal',
        reason: reason || 'Returned to Nodal Officer',
        by: req.user._id,
      });
      rti.log.push({
        date: now,
        actor: req.user.name,
        action: 'return_nodal',
        text: `Returned to Nodal Officer${reason ? ': ' + reason : ''}`,
      });
    } else if (type === 'other_pa') {
      if (!toPanchayat || toPanchayat === rti.panchayat) {
        return res.status(400).json({ message: 'Valid different panchayat required' });
      }
      rti.transferHistory.push({
        date: now,
        fromRole: 'pio',
        toRole: 'nodal',
        toPanchayat,
        reason: reason || 'Transferred to other Public Authority',
        by: req.user._id,
      });
      rti.panchayat = toPanchayat;
      rti.status = 'with_nodal';
      rti.currentHolder = 'nodal';
      rti.nodalDueAt = new Date(now.getTime() + 2 * DAY);
      rti.dueAt = undefined;
      rti.underProcessReason = '';
      rti.underProcessNote = '';
      rti.log.push({
        date: now,
        actor: req.user.name,
        action: 'transfer_pa',
        text: `Transferred to ${PANCHAYATS[toPanchayat]}${reason ? ': ' + reason : ''}`,
      });
    } else {
      rti.transferHistory.push({
        date: now,
        fromRole: 'pio',
        toRole: 'pio',
        reason: reason || 'Transferred to other PIO',
        by: req.user._id,
      });
      rti.log.push({
        date: now,
        actor: req.user.name,
        action: 'transfer_pio',
        text: `Transferred to other PIO${reason ? ': ' + reason : ''}`,
      });
      rti.status = 'with_pio';
    }

    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── PIO: final reply ────────────────────────────────────────────────────────
router.post(
  '/:id/pio/reply',
  protect,
  authorize('pio'),
  [
    body('replyType').isIn(['full', 'partial', 'reject', 'disposed']),
    body('reply').trim().notEmpty().withMessage('Reply text is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!['with_pio', 'under_process', 'transferred'].includes(rti.status)) {
      return res.status(400).json({ message: 'Request not actionable by PIO' });
    }

    const now = new Date();
    const statusMap = { full: 'replied', partial: 'partially_replied', reject: 'rejected', disposed: 'disposed' };
    const labelMap = {
      full: 'Final reply (full)',
      partial: 'Partially accepted/rejected',
      reject: 'Rejected RTI request',
      disposed: 'Request disposed of',
    };

    rti.status = statusMap[req.body.replyType];
    rti.replyType = req.body.replyType;
    rti.reply = req.body.reply;
    rti.repliedBy = req.user._id;
    rti.solvedAt = now;
    rti.currentHolder = 'citizen';
    rti.nudge = false;
    rti.underProcessReason = '';
    rti.underProcessNote = '';
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'final_reply',
      text: `${labelMap[req.body.replyType]}: ${req.body.reply}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── Citizen: First Appeal 19(1) ─────────────────────────────────────────────
router.post(
  '/:id/appeal',
  protect,
  authorize('citizen'),
  [body('grounds').trim().notEmpty().withMessage('Grounds for appeal required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.citizen.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your request' });
    }

    if (rti.firstAppeal && rti.firstAppeal.status && !['returned'].includes(rti.firstAppeal.status)) {
      return res.status(400).json({ message: 'First appeal already filed' });
    }

    const now = new Date();
    rti.status = 'first_appeal';
    rti.currentHolder = 'nodal';
    rti.firstAppeal = {
      filedAt: now,
      grounds: req.body.grounds,
      status: 'pending',
      dueAt: new Date(now.getTime() + 45 * DAY), // FAA decision within 45 days
    };
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'first_appeal',
      text: `First Appeal 19(1) filed: ${req.body.grounds}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── FAA: hearing note ───────────────────────────────────────────────────────
router.post(
  '/:id/faa/hearing',
  protect,
  authorize('faa'),
  [body('note').trim().notEmpty()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!rti.firstAppeal) return res.status(400).json({ message: 'No appeal' });

    const now = new Date();
    rti.status = 'appeal_hearing';
    rti.currentHolder = 'faa';
    rti.firstAppeal.status = 'hearing';
    rti.firstAppeal.hearingNote = req.body.note;
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'hearing',
      text: `Hearing / comments sought: ${req.body.note}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── FAA: decide ─────────────────────────────────────────────────────────────
router.post(
  '/:id/faa/decide',
  protect,
  authorize('faa'),
  [
    body('decision').isIn(['allowed', 'partially_allowed', 'rejected', 'returned']),
    body('note').trim().notEmpty().withMessage('Decision note required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });
    if (!['first_appeal', 'appeal_hearing'].includes(rti.status) || !rti.firstAppeal) {
      return res.status(400).json({ message: 'No appeal pending with FAA' });
    }

    const now = new Date();
    const { decision, note } = req.body;

    if (decision === 'returned') {
      rti.firstAppeal.status = 'returned';
      rti.currentHolder = 'nodal';
      rti.status = 'first_appeal';
      rti.log.push({
        date: now,
        actor: req.user.name,
        action: 'appeal_return',
        text: `FAA returned appeal to Nodal Officer: ${note}`,
      });
    } else {
      rti.firstAppeal.status = decision === 'rejected' ? 'rejected' : 'decided';
      rti.firstAppeal.decision = note;
      rti.firstAppeal.decidedAt = now;
      rti.firstAppeal.decidedBy = req.user._id;
      rti.firstAppeal.hearingNote = note;
      rti.status = 'appeal_decided';
      rti.currentHolder = 'citizen';
      rti.solvedAt = now;
      rti.log.push({
        date: now,
        actor: req.user.name,
        action: 'appeal_decide',
        text: `FAA decision (${decision}): ${note}`,
      });
    }

    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── Nudge ───────────────────────────────────────────────────────────────────
router.post('/:id/nudge', protect, authorize('nodal', 'faa'), async (req, res) => {
  const rti = await RTIRequest.findById(req.params.id);
  if (!rti) return res.status(404).json({ message: 'Request not found' });
  if (rti.panchayat !== req.user.panchayat) return res.status(403).json({ message: 'Not your panchayat' });

  const closed = ['replied', 'partially_replied', 'rejected', 'disposed', 'closed', 'returned_to_applicant', 'appeal_decided'];
  if (closed.includes(rti.status)) return res.status(400).json({ message: 'Already closed' });

  rti.nudge = true;
  rti.log.push({
    date: new Date(),
    actor: req.user.name,
    action: 'nudge',
    text: `${req.user.role.toUpperCase()} reminded the handling officer`,
  });
  await rti.save();
  res.json(await populate(RTIRequest.findById(rti._id)));
});


// ─── Citizen: Second Appeal to KIC 19(3) ─────────────────────────────────────
// File when not satisfied with FAA decision, or no decision within 45 days
router.post(
  '/:id/second-appeal',
  protect,
  authorize('citizen'),
  [body('grounds').trim().notEmpty().withMessage('Grounds for second appeal required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.citizen.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your request' });
    }
    if (rti.secondAppeal && rti.secondAppeal.filedAt) {
      return res.status(400).json({ message: 'Second appeal already filed' });
    }

    // Allowed: after first appeal decided / rejected, or no decision (still in appeal_hearing past due), or appeal_decided
    const ok =
      rti.status === 'appeal_decided' ||
      (rti.firstAppeal && ['decided', 'rejected', 'no_decision'].includes(rti.firstAppeal.status)) ||
      (rti.status === 'appeal_hearing' && rti.firstAppeal?.dueAt && rti.firstAppeal.dueAt < new Date());

    if (!ok && rti.status !== 'appeal_decided') {
      // also allow if first appeal exists and citizen not satisfied
      if (!(rti.firstAppeal && rti.firstAppeal.filedAt)) {
        return res.status(400).json({ message: 'File First Appeal 19(1) before Second Appeal 19(3)' });
      }
    }

    const now = new Date();
    rti.status = 'second_appeal';
    rti.currentHolder = 'kic';
    rti.secondAppeal = {
      filedAt: now,
      grounds: req.body.grounds,
      status: 'pending',
      dueAt: new Date(now.getTime() + 90 * DAY),
    };
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'second_appeal',
      text: `Second Appeal to KIC 19(3) filed: ${req.body.grounds}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

// ─── Citizen: Complaint to KIC 18(1) ─────────────────────────────────────────
// For no reply / delayed reply — diagram shows NO TIME LIMIT path
router.post(
  '/:id/complaint',
  protect,
  authorize('citizen'),
  [body('grounds').trim().notEmpty().withMessage('Grounds for complaint required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const rti = await RTIRequest.findById(req.params.id);
    if (!rti) return res.status(404).json({ message: 'Request not found' });
    if (rti.citizen.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not your request' });
    }
    if (rti.complaint && rti.complaint.filedAt) {
      return res.status(400).json({ message: 'Complaint already filed' });
    }

    // Typically for no-reply / pending beyond 30 days, or any open delay
    const now = new Date();
    rti.status = 'complaint_kic';
    rti.currentHolder = 'kic';
    rti.complaint = {
      filedAt: now,
      grounds: req.body.grounds,
      status: 'pending',
    };
    rti.log.push({
      date: now,
      actor: req.user.name,
      action: 'complaint_kic',
      text: `Complaint to KIC under Section 18(1) filed: ${req.body.grounds}`,
    });
    await rti.save();
    res.json(await populate(RTIRequest.findById(rti._id)));
  }
);

module.exports = router;
