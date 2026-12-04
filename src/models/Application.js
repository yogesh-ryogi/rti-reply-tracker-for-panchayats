const mongoose = require('mongoose');

const logEntrySchema = new mongoose.Schema(
  {
    date: { type: Date, default: Date.now },
    text: { type: String, required: true },
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true },
    reason: { type: String, required: true },
    requestedAt: { type: Date },
    dueAt: { type: Date },
    paid: { type: Boolean, default: false },
    paidAt: { type: Date },
    method: { type: String },
    txnId: { type: String },
  },
  { _id: false }
);

const applicationSchema = new mongoose.Schema(
  {
    appId: { type: String, required: true, unique: true },
    scheme: { type: mongoose.Schema.Types.ObjectId, ref: 'Scheme', required: true },
    citizen: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    panchayat: { type: String, enum: ['alpha', 'beta', 'gamma'], required: true },
    status: {
      type: String,
      enum: ['Submitted', 'Under review', 'Payment requested', 'Payment received', 'Approved', 'Rejected'],
      default: 'Submitted',
    },
    note: { type: String, default: '' },
    reply: { type: String, default: '' },
    sanctionRef: { type: String, default: '' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    payment: paymentSchema,
    log: [logEntrySchema],
    filedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Application', applicationSchema);
