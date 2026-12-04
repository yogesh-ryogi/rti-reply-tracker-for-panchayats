const mongoose = require('mongoose');

const logEntrySchema = new mongoose.Schema(
  {
    date: { type: Date, default: Date.now },
    actor: { type: String, default: '' },
    action: { type: String, default: '' },
    text: { type: String, required: true },
  },
  { _id: false }
);

const transferSchema = new mongoose.Schema(
  {
    date: { type: Date, default: Date.now },
    fromRole: String,
    toRole: String,
    toPanchayat: String,
    reason: String,
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const appealSchema = new mongoose.Schema(
  {
    filedAt: Date,
    grounds: String,
    status: {
      type: String,
      enum: ['pending', 'hearing', 'decided', 'returned', 'rejected', 'no_decision'],
      default: 'pending',
    },
    decision: String,
    decidedAt: Date,
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    hearingNote: String,
    // 45 days from filing for FAA decision
    dueAt: Date,
  },
  { _id: false }
);

const secondAppealSchema = new mongoose.Schema(
  {
    filedAt: Date,
    grounds: String,
    status: {
      type: String,
      enum: ['pending', 'under_process', 'decided', 'rejected'],
      default: 'pending',
    },
    decision: String,
    decidedAt: Date,
    // 90 days window typically referenced after first appeal
    dueAt: Date,
  },
  { _id: false }
);

const complaintSchema = new mongoose.Schema(
  {
    filedAt: Date,
    grounds: String,
    // Complaint u/s 18(1) to KIC — no strict time limit in diagram
    status: {
      type: String,
      enum: ['pending', 'under_process', 'disposed'],
      default: 'pending',
    },
    note: String,
  },
  { _id: false }
);

const rtiRequestSchema = new mongoose.Schema(
  {
    requestId: { type: String, required: true, unique: true },
    panchayat: { type: String, enum: ['alpha', 'beta', 'gamma'], required: true },
    citizen: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    subject: { type: String, required: true, trim: true },
    description: { type: String, default: '' },

    // Route A = Direct to PIO (fast-track), Route B = Via Nodal Officer
    route: { type: String, enum: ['A', 'B'], required: true, default: 'B' },

    status: {
      type: String,
      enum: [
        'submitted',
        'with_nodal',
        'with_pio',
        'under_process',
        'transferred',
        'replied',
        'partially_replied',
        'rejected',
        'disposed',
        'returned_to_applicant',
        'first_appeal',
        'appeal_hearing',
        'appeal_decided',
        'second_appeal',
        'complaint_kic',
        'closed',
      ],
      default: 'submitted',
    },

    currentHolder: {
      type: String,
      enum: ['citizen', 'nodal', 'pio', 'faa', 'kic'],
      default: 'nodal',
    },

    filedAt: { type: Date, default: Date.now },
    // 30-day reply clock starts when request reaches PIO
    dueAt: { type: Date },
    // Route B: Nodal must forward within 2 days
    nodalDueAt: { type: Date },
    // Transfer window 5 days (diagram)
    transferDueAt: { type: Date },

    underProcessReason: {
      type: String,
      enum: [
        '',
        'third_party',
        'additional_payment',
        'under_process',
        'inspection',
        'supporting_docs',
      ],
      default: '',
    },
    underProcessNote: { type: String, default: '' },

    transferHistory: [transferSchema],

    replyType: {
      type: String,
      enum: ['', 'full', 'partial', 'reject', 'disposed'],
      default: '',
    },
    reply: { type: String, default: '' },
    repliedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    solvedAt: { type: Date },

    firstAppeal: appealSchema,
    secondAppeal: secondAppealSchema,
    complaint: complaintSchema,

    nudge: { type: Boolean, default: false },
    log: [logEntrySchema],
  },
  { timestamps: true }
);

rtiRequestSchema.virtual('daysLeft').get(function () {
  const closed = [
    'replied', 'partially_replied', 'rejected', 'disposed', 'closed',
    'returned_to_applicant', 'appeal_decided', 'second_appeal', 'complaint_kic',
  ];
  if (closed.includes(this.status) && !['second_appeal', 'complaint_kic', 'first_appeal', 'appeal_hearing'].includes(this.status)) {
    if (!['second_appeal', 'complaint_kic'].includes(this.status)) return null;
  }
  if (!this.dueAt) return null;
  return Math.ceil((this.dueAt - new Date()) / (1000 * 60 * 60 * 24));
});

rtiRequestSchema.virtual('nodalDaysLeft').get(function () {
  if (this.status !== 'with_nodal' || !this.nodalDueAt) return null;
  return Math.ceil((this.nodalDueAt - new Date()) / (1000 * 60 * 60 * 24));
});

rtiRequestSchema.virtual('appealDaysLeft').get(function () {
  if (!this.firstAppeal || !this.firstAppeal.dueAt) return null;
  if (!['first_appeal', 'appeal_hearing'].includes(this.status)) return null;
  return Math.ceil((this.firstAppeal.dueAt - new Date()) / (1000 * 60 * 60 * 24));
});

rtiRequestSchema.virtual('statusZone').get(function () {
  if (this.status === 'second_appeal') return { label: 'Second Appeal KIC', color: 'warn' };
  if (this.status === 'complaint_kic') return { label: 'Complaint KIC 18(1)', color: 'crit' };
  if (this.status === 'first_appeal' || this.status === 'appeal_hearing') {
    return { label: 'First Appeal 19(1)', color: 'warn' };
  }
  if (this.status === 'appeal_decided') return { label: 'Appeal Decided', color: 'muted' };

  const closed = ['replied', 'partially_replied', 'rejected', 'disposed', 'closed', 'returned_to_applicant'];
  if (closed.includes(this.status)) {
    return { label: this.status.replace(/_/g, ' '), color: 'muted' };
  }
  if (this.status === 'under_process') return { label: 'Under Process', color: 'warn' };
  if (this.status === 'transferred') return { label: 'Transferred', color: 'warn' };
  if (this.status === 'with_nodal') {
    const left = this.nodalDaysLeft;
    if (left != null && left < 0) return { label: 'Nodal Overdue (2d)', color: 'bad' };
    if (left != null && left <= 1) return { label: 'Nodal Critical', color: 'crit' };
    return { label: 'With Nodal', color: 'ok' };
  }
  const left = this.daysLeft;
  if (left == null) return { label: this.status.replace(/_/g, ' '), color: 'muted' };
  if (left < 0) return { label: 'Overdue (30d)', color: 'bad' };
  if (left <= 2) return { label: 'Critical', color: 'crit' };
  if (left <= 10) return { label: 'Due soon', color: 'warn' };
  return { label: 'On track', color: 'ok' };
});

rtiRequestSchema.set('toJSON', { virtuals: true });
rtiRequestSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('RTIRequest', rtiRequestSchema);
