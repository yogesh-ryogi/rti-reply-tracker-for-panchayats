require('dotenv').config();
const mongoose = require('mongoose');
const User = require('./models/User');
const RTIRequest = require('./models/RTIRequest');
const Scheme = require('./models/Scheme');
const Application = require('./models/Application');

const PANCHAYATS = ['alpha', 'beta', 'gamma'];
const DAY = 24 * 60 * 60 * 1000;

async function seed() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB');

  await Promise.all([
    User.deleteMany({}),
    RTIRequest.deleteMany({}),
    Scheme.deleteMany({}),
    Application.deleteMany({}),
  ]);

  // Citizens
  const ramesh = await User.create({
    name: 'Ramesh K',
    email: 'ramesh@test.com',
    password: 'abc123',
    phone: '90000 00001',
    role: 'citizen',
    joinedAt: new Date(Date.now() - 120 * DAY),
  });
  const lakshmi = await User.create({
    name: 'Lakshmi S',
    email: 'lakshmi@test.com',
    password: 'abc123',
    phone: '90000 00002',
    role: 'citizen',
    joinedAt: new Date(Date.now() - 90 * DAY),
  });

  // Officers per panchayat
  const nodals = {};
  const pios = {};
  const faas = {};

  for (const g of PANCHAYATS) {
    nodals[g] = await User.create({
      name: `Nodal Officer ${g.charAt(0).toUpperCase() + g.slice(1)}`,
      email: `nodal.${g}@demo.com`,
      password: 'nodal123',
      role: 'nodal',
      panchayat: g,
    });
    faas[g] = await User.create({
      name: `FAA ${g.charAt(0).toUpperCase() + g.slice(1)}`,
      email: `faa.${g}@demo.com`,
      password: 'faa123',
      role: 'faa',
      panchayat: g,
    });
  }

  pios.alpha = [
    await User.create({
      name: 'Suresh (PIO)',
      email: 'pio.alpha@demo.com',
      password: 'pio123',
      role: 'pio',
      panchayat: 'alpha',
    }),
    await User.create({
      name: 'Meena (PIO)',
      email: 'pio2.alpha@demo.com',
      password: 'pio123',
      role: 'pio',
      panchayat: 'alpha',
    }),
  ];
  pios.beta = [
    await User.create({
      name: 'Kavitha (PIO)',
      email: 'pio.beta@demo.com',
      password: 'pio123',
      role: 'pio',
      panchayat: 'beta',
    }),
  ];
  pios.gamma = [
    await User.create({
      name: 'Prakash (PIO)',
      email: 'pio.gamma@demo.com',
      password: 'pio123',
      role: 'pio',
      panchayat: 'gamma',
    }),
  ];

  const now = Date.now();

  // Helper
  const createRTI = async (opts) => {
    const filedAt = new Date(now - (opts.filedDaysAgo || 0) * DAY);
    const doc = {
      requestId: opts.id,
      panchayat: opts.panchayat,
      citizen: opts.citizen._id,
      subject: opts.subject,
      description: opts.description || '',
      route: opts.route || 'B',
      status: opts.status,
      currentHolder: opts.currentHolder,
      filedAt,
      dueAt: opts.dueAt,
      nodalDueAt: opts.nodalDueAt,
      underProcessReason: opts.underProcessReason || '',
      underProcessNote: opts.underProcessNote || '',
      replyType: opts.replyType || '',
      reply: opts.reply || '',
      repliedBy: opts.repliedBy || undefined,
      solvedAt: opts.solvedAt,
      firstAppeal: opts.firstAppeal,
      log: opts.log || [{ date: filedAt, actor: opts.citizen.name, action: 'submit', text: `Submitted by ${opts.citizen.name}` }],
      nudge: opts.nudge || false,
    };
    return RTIRequest.create(doc);
  };

  // ── Sample RTIs covering the lifecycle ───────────────────────────────────

  // 1. Route B — still with Nodal (1 day old, 1 day left on 2-day clock)
  await createRTI({
    id: 'RTI-001',
    panchayat: 'alpha',
    citizen: ramesh,
    subject: 'MGNREGA muster rolls 2025-26',
    route: 'B',
    status: 'with_nodal',
    currentHolder: 'nodal',
    filedDaysAgo: 1,
    nodalDueAt: new Date(now + 1 * DAY),
    log: [
      { date: new Date(now - DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route B (Via Nodal Officer)' },
    ],
  });

  // 2. Route B — with PIO, on track
  await createRTI({
    id: 'RTI-002',
    panchayat: 'alpha',
    citizen: lakshmi,
    subject: 'Ration card beneficiary list',
    route: 'B',
    status: 'with_pio',
    currentHolder: 'pio',
    filedDaysAgo: 10,
    dueAt: new Date(now + 22 * DAY),
    log: [
      { date: new Date(now - 10 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 9 * DAY), actor: nodals.alpha.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
    ],
  });

  // 3. Route A — direct to PIO, critical (2 days left)
  await createRTI({
    id: 'RTI-003',
    panchayat: 'alpha',
    citizen: ramesh,
    subject: 'Borewell tender documents',
    route: 'A',
    status: 'with_pio',
    currentHolder: 'pio',
    filedDaysAgo: 28,
    dueAt: new Date(now + 2 * DAY),
    log: [
      { date: new Date(now - 28 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route A (Direct to PIO)' },
    ],
  });

  // 4. Under process — additional payment
  await createRTI({
    id: 'RTI-004',
    panchayat: 'beta',
    citizen: ramesh,
    subject: 'Street light repair expenses',
    route: 'B',
    status: 'under_process',
    currentHolder: 'pio',
    filedDaysAgo: 15,
    dueAt: new Date(now + 17 * DAY),
    underProcessReason: 'additional_payment',
    underProcessNote: 'Fee of ₹50 required for certified copies',
    log: [
      { date: new Date(now - 15 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 14 * DAY), actor: nodals.beta.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 5 * DAY), actor: pios.beta[0].name, action: 'under_process', text: 'Marked under process: Additional payment required — Fee of ₹50 required for certified copies' },
    ],
  });

  // 5. Overdue with PIO
  await createRTI({
    id: 'RTI-005',
    panchayat: 'beta',
    citizen: lakshmi,
    subject: 'Village fund audit report',
    route: 'B',
    status: 'with_pio',
    currentHolder: 'pio',
    filedDaysAgo: 35,
    dueAt: new Date(now - 3 * DAY),
    nudge: true,
    log: [
      { date: new Date(now - 35 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 33 * DAY), actor: nodals.beta.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 2 * DAY), actor: nodals.beta.name, action: 'nudge', text: 'NODAL reminded the handling officer' },
    ],
  });

  // 6. Fully replied
  await createRTI({
    id: 'RTI-006',
    panchayat: 'alpha',
    citizen: ramesh,
    subject: 'Panchayat meeting minutes',
    route: 'B',
    status: 'replied',
    currentHolder: 'citizen',
    filedDaysAgo: 45,
    dueAt: new Date(now - 13 * DAY),
    replyType: 'full',
    reply: 'Minutes of all meetings for 2024-25 sent as PDF attachments.',
    repliedBy: pios.alpha[0]._id,
    solvedAt: new Date(now - 20 * DAY),
    log: [
      { date: new Date(now - 45 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 44 * DAY), actor: nodals.alpha.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 20 * DAY), actor: pios.alpha[0].name, action: 'final_reply', text: 'Final reply (full): Minutes of all meetings for 2024-25 sent as PDF attachments.' },
    ],
  });

  // 7. Rejected — citizen can appeal
  await createRTI({
    id: 'RTI-007',
    panchayat: 'alpha',
    citizen: lakshmi,
    subject: 'Confidential staff ACRs',
    route: 'A',
    status: 'rejected',
    currentHolder: 'citizen',
    filedDaysAgo: 40,
    dueAt: new Date(now - 10 * DAY),
    replyType: 'reject',
    reply: 'Exempted under Section 8(1)(j) — personal information.',
    repliedBy: pios.alpha[1]._id,
    solvedAt: new Date(now - 12 * DAY),
    log: [
      { date: new Date(now - 40 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route A (Direct to PIO)' },
      { date: new Date(now - 12 * DAY), actor: pios.alpha[1].name, action: 'final_reply', text: 'Rejected RTI request: Exempted under Section 8(1)(j) — personal information.' },
    ],
  });

  // 8. First appeal pending with Nodal
  await createRTI({
    id: 'RTI-008',
    panchayat: 'alpha',
    citizen: ramesh,
    subject: 'Road repair estimate (appealed)',
    route: 'B',
    status: 'first_appeal',
    currentHolder: 'nodal',
    filedDaysAgo: 50,
    dueAt: new Date(now - 18 * DAY),
    replyType: 'partial',
    reply: 'Only summary provided; detailed estimate withheld.',
    repliedBy: pios.alpha[0]._id,
    solvedAt: new Date(now - 25 * DAY),
    firstAppeal: {
      filedAt: new Date(now - 5 * DAY),
      grounds: 'Incomplete information — full estimate and work order not provided.',
      status: 'pending',
    },
    log: [
      { date: new Date(now - 50 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 48 * DAY), actor: nodals.alpha.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 25 * DAY), actor: pios.alpha[0].name, action: 'final_reply', text: 'Partially accepted/rejected: Only summary provided; detailed estimate withheld.' },
      { date: new Date(now - 5 * DAY), actor: ramesh.name, action: 'first_appeal', text: 'First Appeal 19(1) filed: Incomplete information — full estimate and work order not provided.' },
    ],
  });

  // 9. Appeal under FAA hearing
  await createRTI({
    id: 'RTI-009',
    panchayat: 'beta',
    citizen: lakshmi,
    subject: 'Housing scheme beneficiaries (appealed)',
    route: 'B',
    status: 'appeal_hearing',
    currentHolder: 'faa',
    filedDaysAgo: 60,
    dueAt: new Date(now - 28 * DAY),
    replyType: 'reject',
    reply: 'Information not available in the form requested.',
    repliedBy: pios.beta[0]._id,
    solvedAt: new Date(now - 35 * DAY),
    firstAppeal: {
      filedAt: new Date(now - 20 * DAY),
      grounds: 'PIO wrongly rejected; records exist in office.',
      status: 'hearing',
      hearingNote: 'Summoned PIO for comments; hearing scheduled.',
    },
    log: [
      { date: new Date(now - 60 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 58 * DAY), actor: nodals.beta.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 35 * DAY), actor: pios.beta[0].name, action: 'final_reply', text: 'Rejected RTI request: Information not available in the form requested.' },
      { date: new Date(now - 20 * DAY), actor: lakshmi.name, action: 'first_appeal', text: 'First Appeal 19(1) filed: PIO wrongly rejected; records exist in office.' },
      { date: new Date(now - 18 * DAY), actor: nodals.beta.name, action: 'forward_appeal', text: 'Nodal Officer forwarded First Appeal to First Appellate Authority (FAA)' },
      { date: new Date(now - 10 * DAY), actor: faas.beta.name, action: 'hearing', text: 'Hearing / comments sought: Summoned PIO for comments; hearing scheduled.' },
    ],
  });

  // 10. Disposed / closed
  await createRTI({
    id: 'RTI-010',
    panchayat: 'gamma',
    citizen: lakshmi,
    subject: 'Toilet construction list',
    route: 'B',
    status: 'disposed',
    currentHolder: 'citizen',
    filedDaysAgo: 55,
    dueAt: new Date(now - 23 * DAY),
    replyType: 'disposed',
    reply: 'All requested documents provided. Request disposed of.',
    repliedBy: pios.gamma[0]._id,
    solvedAt: new Date(now - 30 * DAY),
    log: [
      { date: new Date(now - 55 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 53 * DAY), actor: nodals.gamma.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 30 * DAY), actor: pios.gamma[0].name, action: 'final_reply', text: 'Request disposed of: All requested documents provided. Request disposed of.' },
    ],
  });

  // 11. Nodal overdue (Route B, 3 days old — past 2-day forward limit)
  await createRTI({
    id: 'RTI-011',
    panchayat: 'gamma',
    citizen: ramesh,
    subject: 'Water tank construction bills',
    route: 'B',
    status: 'with_nodal',
    currentHolder: 'nodal',
    filedDaysAgo: 3,
    nodalDueAt: new Date(now - 1 * DAY),
    log: [
      { date: new Date(now - 3 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route B (Via Nodal Officer)' },
    ],
  });

  // 12. Partially replied
  await createRTI({
    id: 'RTI-012',
    panchayat: 'beta',
    citizen: ramesh,
    subject: 'Tax collection register',
    route: 'A',
    status: 'partially_replied',
    currentHolder: 'citizen',
    filedDaysAgo: 38,
    dueAt: new Date(now - 8 * DAY),
    replyType: 'partial',
    reply: 'Register extract for Q1–Q2 provided. Q3–Q4 still under compilation.',
    repliedBy: pios.beta[0]._id,
    solvedAt: new Date(now - 10 * DAY),
    log: [
      { date: new Date(now - 38 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route A (Direct to PIO)' },
      { date: new Date(now - 10 * DAY), actor: pios.beta[0].name, action: 'final_reply', text: 'Partially accepted/rejected: Register extract for Q1–Q2 provided. Q3–Q4 still under compilation.' },
    ],
  });


  // 13. Appeal decided — ready for second appeal
  await createRTI({
    id: 'RTI-013',
    panchayat: 'alpha',
    citizen: lakshmi,
    subject: 'School building grant (appeal decided)',
    route: 'B',
    status: 'appeal_decided',
    currentHolder: 'citizen',
    filedDaysAgo: 80,
    dueAt: new Date(now - 48 * DAY),
    replyType: 'reject',
    reply: 'Documents not held by this office.',
    repliedBy: pios.alpha[0]._id,
    solvedAt: new Date(now - 55 * DAY),
    firstAppeal: {
      filedAt: new Date(now - 40 * DAY),
      grounds: 'PIO rejection is incorrect; records exist.',
      status: 'rejected',
      decision: 'Appeal rejected after hearing. PIO order upheld.',
      decidedAt: new Date(now - 10 * DAY),
      decidedBy: faas.alpha._id,
      dueAt: new Date(now - 40 * DAY + 45 * DAY),
    },
    log: [
      { date: new Date(now - 80 * DAY), actor: lakshmi.name, action: 'submit', text: 'Citizen filed RTI via Route B' },
      { date: new Date(now - 78 * DAY), actor: nodals.alpha.name, action: 'forward_to_pio', text: 'Nodal Officer forwarded request to PIO' },
      { date: new Date(now - 55 * DAY), actor: pios.alpha[0].name, action: 'final_reply', text: 'Rejected RTI request: Documents not held by this office.' },
      { date: new Date(now - 40 * DAY), actor: lakshmi.name, action: 'first_appeal', text: 'First Appeal 19(1) filed: PIO rejection is incorrect; records exist.' },
      { date: new Date(now - 38 * DAY), actor: nodals.alpha.name, action: 'forward_appeal', text: 'Nodal Officer forwarded First Appeal to FAA' },
      { date: new Date(now - 10 * DAY), actor: faas.alpha.name, action: 'appeal_decide', text: 'FAA decision (rejected): Appeal rejected after hearing. PIO order upheld.' },
    ],
  });

  // 14. No reply overdue — complaint path
  await createRTI({
    id: 'RTI-014',
    panchayat: 'gamma',
    citizen: ramesh,
    subject: 'Community hall construction cost (no reply)',
    route: 'A',
    status: 'with_pio',
    currentHolder: 'pio',
    filedDaysAgo: 45,
    dueAt: new Date(now - 15 * DAY),
    log: [
      { date: new Date(now - 45 * DAY), actor: ramesh.name, action: 'submit', text: 'Citizen filed RTI via Route A (Direct to PIO)' },
    ],
  });

  // Schemes
  const schemeNow = Date.now();
  await Scheme.create({
    schemeId: 'SCH-001',
    name: 'MGNREGA Job Card',
    level: 'Central',
    issuedAt: new Date(schemeNow - 30 * DAY),
    deadline: new Date(schemeNow + 60 * DAY),
    summary: 'Apply for a new job card or update existing details under MGNREGA.',
    benefit: 'Guaranteed 100 days of wage employment per household.',
    eligibility: 'Adult members of rural households willing to do unskilled manual work.',
    documents: 'Aadhaar, Ration card, Photo',
    howToApply: 'Apply online through this portal or at the Gram Panchayat office.',
  });
  await Scheme.create({
    schemeId: 'SCH-002',
    name: 'PMAY Housing Assistance',
    level: 'Central',
    issuedAt: new Date(schemeNow - 20 * DAY),
    deadline: new Date(schemeNow + 90 * DAY),
    summary: 'Pradhan Mantri Awas Yojana – housing assistance for eligible rural families.',
    benefit: 'Financial assistance for construction of pucca house.',
    eligibility: 'Households without pucca house, as per SECC / Awaas+ list.',
    documents: 'Aadhaar, Income certificate, Land record',
    howToApply: 'Apply via Gram Panchayat or this portal with required documents.',
  });
  await Scheme.create({
    schemeId: 'SCH-003',
    name: 'Ration Card New / Modification',
    level: 'State',
    issuedAt: new Date(schemeNow - 10 * DAY),
    deadline: new Date(schemeNow + 45 * DAY),
    summary: 'Apply for a new ration card or modify existing beneficiary details.',
    benefit: 'Access to subsidised food grains under NFSA / state scheme.',
    eligibility: 'Eligible households as per state food department norms.',
    documents: 'Aadhaar, Address proof, Photo',
    howToApply: 'Submit application online or at the designated FPS / GP office.',
  });

  console.log('Seed complete.');
  console.log('Demo accounts:');
  console.log('  Citizen: ramesh@test.com / abc123');
  console.log('  Nodal:   nodal.alpha@demo.com / nodal123');
  console.log('  PIO:     pio.alpha@demo.com / pio123');
  console.log('  FAA:     faa.alpha@demo.com / faa123');
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
