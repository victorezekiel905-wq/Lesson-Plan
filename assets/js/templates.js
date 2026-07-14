export const lessonPlanTemplateCatalog = [
  {
    curriculum: 'Nigerian',
    title: 'Nigerian Weekly Mastery Layout',
    description: 'Objective-driven plan with prior knowledge, instructional materials, HOTS prompts and reflection blocks for Nigerian classrooms.',
    sections: ['Objectives', 'Introduction', 'Lesson Development', 'Guided Practice', 'Assessment', 'Homework', 'Reflection']
  },
  {
    curriculum: 'Cambridge',
    title: 'Cambridge Inquiry Sequence',
    description: 'Cambridge-ready flow with success criteria, inquiry prompts, collaborative tasks and plenary review.',
    sections: ['Learning Intentions', 'Success Criteria', 'Starter', 'Inquiry Tasks', 'Differentiation', 'Exit Ticket']
  },
  {
    curriculum: 'British',
    title: 'British Standards Lesson Flow',
    description: 'Structured scheme with retrieval practice, teaching input, paired learning and assessment for learning.',
    sections: ['Learning Goals', 'Do Now', 'Modelling', 'Activities', 'Assessment for Learning', 'Homework']
  },
  {
    curriculum: 'American',
    title: 'US Standards Classroom Plan',
    description: 'Bell-ringer, direct instruction, collaborative work, closure and reflection aligned to grade-level expectations.',
    sections: ['Standards Alignment', 'Bell Ringer', 'Direct Instruction', 'Small Group Tasks', 'Independent Practice', 'Closure']
  },
  {
    curriculum: 'IB',
    title: 'IB Concept-Based Plan',
    description: 'Inquiry-rich design with ATL skills, key concepts, statement of inquiry and reflective transfer tasks.',
    sections: ['Key Concepts', 'Inquiry Questions', 'ATL Skills', 'Learning Experiences', 'Assessment', 'Reflection']
  }
];

export const pricingPlans = [
  {
    id: 'starter_monthly',
    name: 'Starter Monthly',
    price: 3000,
    currency: 'NGN',
    interval: 'Monthly',
    badge: '',
    description: 'Unlimited lesson plans, unlimited timetables, AI video generation, premium templates and export toolkit.',
    features: ['Unlimited Lesson Plans', 'Unlimited Timetables', 'AI Video Generation (10/cycle)', 'Priority AI Generation', 'DOCX & PDF Export', 'Premium Templates']
  },
  {
    id: 'professional_quarterly',
    name: 'Professional Quarterly',
    price: 8000,
    currency: 'NGN',
    interval: '3 Months',
    badge: 'Most Popular',
    description: 'Quarterly savings with full premium access and educator workflow tooling.',
    features: ['Everything in Starter', 'AI Video Generation (30/cycle)', 'Quarterly Savings', 'Priority Queue', 'Bulk Template Library', 'Analytics Snapshot']
  },
  {
    id: 'business_semi_annual',
    name: 'Business Semi-Annual',
    price: 14000,
    currency: 'NGN',
    interval: '6 Months',
    badge: 'Best Value',
    description: 'Best for schools needing uninterrupted premium access through two terms.',
    features: ['Everything in Professional', 'AI Video Generation (80/cycle)', 'Team-ready Planning Workflow', 'Longer Subscription Window', 'Reduced Cost Per Month']
  },
  {
    id: 'enterprise_annual',
    name: 'Enterprise Annual',
    price: 25000,
    currency: 'NGN',
    interval: 'Yearly',
    badge: 'Maximum Savings',
    description: 'Annual access with the strongest savings and top-tier planning convenience.',
    features: ['Everything in Business', 'AI Video Generation (250/cycle)', 'Highest Savings', 'Annual Renewal Simplicity', 'Premium Highlighting']
  }
];

export const timetableDefaults = {
  schoolDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  periods: ['08:00 - 08:40', '08:40 - 09:20', '09:20 - 10:00', '10:20 - 11:00', '11:00 - 11:40', '11:40 - 12:20', '12:40 - 13:20']
};
