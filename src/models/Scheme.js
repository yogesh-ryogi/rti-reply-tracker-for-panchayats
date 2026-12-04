const mongoose = require('mongoose');

const schemeSchema = new mongoose.Schema(
  {
    schemeId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    level: { type: String, enum: ['Central', 'State'], required: true },
    issuedAt: { type: Date, required: true },
    deadline: { type: Date, required: true },
    summary: { type: String, required: true },
    benefit: { type: String, required: true },
    eligibility: { type: String, required: true },
    documents: { type: String, required: true },
    howToApply: { type: String, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Scheme', schemeSchema);
