const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const generateToken = require('../utils/generateToken');
const { protect } = require('../middleware/auth');

const router = express.Router();

const PANCHAYATS = {
  alpha: 'Alpha Gram Panchayat',
  beta: 'Beta Gram Panchayat',
  gamma: 'Gamma Gram Panchayat',
};

// Register (citizen only)
router.post(
  '/register',
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('email').isEmail().withMessage('Valid email required'),
    body('password').isLength({ min: 6 }).withMessage('Password min 6 chars'),
    body('phone').optional().trim(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { name, email, password, phone } = req.body;
    const exists = await User.findOne({ email: email.toLowerCase() });
    if (exists) return res.status(400).json({ message: 'Email already registered' });

    const user = await User.create({
      name,
      email: email.toLowerCase(),
      password,
      phone: phone || '',
      role: 'citizen',
    });

    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      joinedAt: user.joinedAt,
      token: generateToken(user._id),
    });
  }
);

// Login
router.post(
  '/login',
  [
    body('email').isEmail().withMessage('Valid email required'),
    body('password').notEmpty().withMessage('Password required'),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { email, password, role, panchayat } = req.body;
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await user.matchPassword(password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    if (role && user.role !== role) {
      return res.status(401).json({ message: `This is not a ${role} account` });
    }
    if (['nodal', 'pio', 'faa'].includes(user.role) && panchayat && user.panchayat !== panchayat) {
      return res.status(401).json({ message: 'This account does not belong to the selected panchayat' });
    }

    res.json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      panchayat: user.panchayat,
      panchayatName: user.panchayat ? PANCHAYATS[user.panchayat] : null,
      joinedAt: user.joinedAt,
      token: generateToken(user._id),
    });
  }
);

// Get current user
router.get('/me', protect, async (req, res) => {
  res.json({
    _id: req.user._id,
    name: req.user.name,
    email: req.user.email,
    phone: req.user.phone,
    role: req.user.role,
    panchayat: req.user.panchayat,
    panchayatName: req.user.panchayat ? PANCHAYATS[req.user.panchayat] : null,
    joinedAt: req.user.joinedAt,
  });
});

// Demo credentials helper
router.get('/demo-accounts', (req, res) => {
  res.json({
    citizens: [
      { email: 'ramesh@test.com', password: 'abc123', name: 'Ramesh K' },
      { email: 'lakshmi@test.com', password: 'abc123', name: 'Lakshmi S' },
    ],
    nodal: [
      { email: 'nodal.alpha@demo.com', password: 'nodal123', panchayat: 'alpha' },
      { email: 'nodal.beta@demo.com', password: 'nodal123', panchayat: 'beta' },
      { email: 'nodal.gamma@demo.com', password: 'nodal123', panchayat: 'gamma' },
    ],
    pio: [
      { email: 'pio.alpha@demo.com', password: 'pio123', panchayat: 'alpha' },
      { email: 'pio2.alpha@demo.com', password: 'pio123', panchayat: 'alpha' },
      { email: 'pio.beta@demo.com', password: 'pio123', panchayat: 'beta' },
      { email: 'pio.gamma@demo.com', password: 'pio123', panchayat: 'gamma' },
    ],
    faa: [
      { email: 'faa.alpha@demo.com', password: 'faa123', panchayat: 'alpha' },
      { email: 'faa.beta@demo.com', password: 'faa123', panchayat: 'beta' },
      { email: 'faa.gamma@demo.com', password: 'faa123', panchayat: 'gamma' },
    ],
  });
});

module.exports = router;
