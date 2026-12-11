/**
 * Industry Blueprints (PRD §2.1 / M12). Each is a JSON bundle of entities, forms, workflows,
 * terminology, role templates and KPIs. Super Admin applies one at onboarding (or a blank canvas);
 * the tenant may freely modify every element afterwards.
 */
import type { Blueprint, RoleTemplate } from '@/types';
import { customerSystemFields, entity, fld, form, kpi, wf } from './builders';
import { FIELD_PERMS, HEAD_PERMS, MANAGER_PERMS, entityPerm } from './permissions';

const ent = (keys: string[], actions: ('view' | 'create' | 'edit' | 'delete')[]) => keys.flatMap((k) => actions.map((a) => entityPerm(k, a)));

function roles(
  head: string,
  l2: string,
  l3: string,
  field: string,
  special: { name: string; description: string; perms: string[] } | null,
  entityKeys: string[],
): RoleTemplate[] {
  const list: RoleTemplate[] = [
    { name: head, description: 'Top of the reporting tree; organization-wide visibility.', dataScope: 'ORG', permissions: [...HEAD_PERMS, ...ent(entityKeys, ['view', 'create', 'edit', 'delete'])] },
    { name: l2, description: 'Second-line manager; sees the full reporting subtree.', dataScope: 'REPORTING_SUBTREE', permissions: [...MANAGER_PERMS, 'report.builder.use', ...ent(entityKeys, ['view', 'create', 'edit'])] },
    { name: l3, description: 'First-line manager; approves plans, leave, claims for direct team.', dataScope: 'REPORTING_SUBTREE', permissions: [...MANAGER_PERMS, ...ent(entityKeys, ['view', 'create', 'edit'])] },
    { name: field, description: 'Field workforce; own data only, mobile-first.', dataScope: 'OWN', permissions: [...FIELD_PERMS, ...ent(entityKeys, ['view', 'create'])] },
  ];
  if (special) list.push({ name: special.name, description: special.description, dataScope: 'TERRITORY_SUBTREE', permissions: special.perms });
  return list;
}

const UPDATED = '2026-10-14T10:00:00.000Z';

/* ============================== FMCG ============================== */
const FMCG_TYPES = ['Kirana / General Trade', 'Supermarket', 'Chemist', 'Wholesaler', 'Paan Plus', 'Modern Trade'];
const fmcg: Blueprint = {
  code: 'FMCG',
  name: 'FMCG & Consumer Goods',
  industry: 'FMCG & Consumer Goods',
  fit: 'Strong Fit',
  description: 'Outlet universe, A/B/C coverage frequency, offline order capture, stock/facing/competitor shelf feedback with photos, distributor activity log.',
  icon: 'ShoppingCart',
  version: '3.1.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Outlet', customers: 'Outlets', beat: 'Route', beats: 'Routes', beatPlan: 'Route Plan', beatPlans: 'Route Plans' },
  levels: { ORG_REPORTING: ['National', 'Zone', 'Area', 'Route'], TERRITORY: ['Country', 'State', 'City', 'Route'] },
  customerTypes: FMCG_TYPES,
  entities: [
    entity('customer', 'Outlet', 'Outlets', 'Store', 'Retail outlet universe with A/B/C coverage class.', [
      ...customerSystemFields(FMCG_TYPES),
      fld('outlet_size', 'Outlet size', 'dropdown', { options: ['Small', 'Medium', 'Large'], showInList: true }),
      fld('monthly_potential', 'Monthly potential', 'currency', { min: 0 }),
      fld('visi_cooler', 'Visi-cooler placed', 'checkbox'),
      fld('credit_days', 'Credit days', 'number', { min: 0, max: 60 }),
      fld('gstin', 'GSTIN', 'text', { pattern: '^[0-9A-Z]{15}$' }),
      fld('shop_photo', 'Shop front photo', 'photo'),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('order', 'Order', 'Orders', 'ShoppingCart', 'Secondary sales orders captured offline at the outlet.', [
      fld('order_no', 'Order no.', 'text', { required: true, showInList: true }),
      fld('outlet', 'Outlet', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('order_date', 'Order date', 'date', { required: true, showInList: true }),
      fld('items', 'Items (SKU × qty)', 'textarea', { required: true }),
      fld('lines', 'Lines', 'number', { min: 1 }),
      fld('order_value', 'Order value', 'currency', { required: true, min: 0, showInList: true }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cash', 'Credit', 'UPI'] }),
      fld('delivery_date', 'Expected delivery', 'date'),
    ], { workflowKey: 'order', relationships: [{ id: 'rel_order_outlet', key: 'outlet', label: 'Outlet', targetEntityKey: 'customer', cardinality: 'MANY_TO_ONE' }] }),
    entity('shelf_audit', 'Shelf & Stock Audit', 'Shelf & Stock Audits', 'LayoutGrid', 'Facings, stock status and competitor activity with photos.', [
      fld('outlet', 'Outlet', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('audit_date', 'Audit date', 'date', { required: true, showInList: true }),
      fld('facings', 'Facings (count)', 'number', { min: 0, showInList: true }),
      fld('stock_status', 'Stock status', 'dropdown', { options: ['In stock', 'Low stock', 'Out of stock'], showInList: true }),
      fld('competitor_brand', 'Competitor brand seen', 'text'),
      fld('competitor_activity', 'Competitor activity', 'textarea'),
      fld('shelf_photo', 'Shelf photo', 'photo', { required: true }),
    ]),
    entity('distributor', 'Distributor', 'Distributors', 'Truck', 'Distributor master with stock and credit position.', [
      fld('name', 'Distributor name', 'text', { required: true, showInList: true }),
      fld('code', 'Code', 'text', { required: true, showInList: true }),
      fld('city', 'City', 'text', { showInList: true }),
      fld('credit_limit', 'Credit limit', 'currency'),
      fld('contact', 'Contact number', 'phone'),
      fld('stock_days', 'Stock days', 'number', { showInList: true }),
    ]),
  ],
  forms: [
    form('outlet_visit', 'Outlet Visit Report', 'VISIT', 'Captured at every outlet call; conditional order and competitor sections.', [
      fld('visit_purpose', 'Visit purpose', 'dropdown', { required: true, options: ['Order booking', 'Collection', 'Merchandising', 'Relationship'] }),
      fld('order_taken', 'Order taken?', 'checkbox'),
      fld('order_value', 'Order value', 'currency', { required: true, min: 0, visibleIf: { fieldKey: 'order_taken', operator: 'eq', value: true } }),
      fld('lines_sold', 'Lines sold', 'number', { min: 1, visibleIf: { fieldKey: 'order_taken', operator: 'eq', value: true } }),
      fld('stock_status', 'Our stock at outlet', 'dropdown', { options: ['In stock', 'Low stock', 'Out of stock'] }),
      fld('shelf_photo', 'Shelf photo', 'photo', { required: true }),
      fld('competitor_seen', 'Competitor activity seen?', 'checkbox'),
      fld('competitor_notes', 'Competitor notes', 'textarea', { visibleIf: { fieldKey: 'competitor_seen', operator: 'eq', value: true } }),
      fld('retailer_rating', 'Retailer satisfaction', 'rating', { max: 5 }),
      fld('retailer_signature', 'Retailer signature', 'signature', { visibleIf: { fieldKey: 'order_taken', operator: 'eq', value: true } }),
    ]),
    form('order_capture', 'Order Capture', 'ORDER', 'Offline order with lines and payment mode.', [
      fld('outlet', 'Outlet', 'reference', { required: true, referenceEntity: 'customer' }),
      fld('items', 'Items (SKU × qty)', 'textarea', { required: true }),
      fld('order_value', 'Order value', 'currency', { required: true }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cash', 'Credit', 'UPI'] }),
    ], { entityKey: 'order' }),
    form('shelf_audit', 'Shelf & Competitor Audit', 'INSPECTION', 'Stock / facing / competitor shelf feedback with photos.', [
      fld('facings', 'Facings (count)', 'number', { required: true, min: 0 }),
      fld('stock_status', 'Stock status', 'dropdown', { options: ['In stock', 'Low stock', 'Out of stock'] }),
      fld('competitor_brand', 'Competitor brand', 'text'),
      fld('shelf_photo', 'Shelf photo', 'photo', { required: true }),
    ], { entityKey: 'shelf_audit' }),
    form('distributor_log', 'Distributor Activity Log', 'SURVEY', 'Weekly distributor review.', [
      fld('distributor', 'Distributor', 'reference', { required: true, referenceEntity: 'distributor' }),
      fld('activity_type', 'Activity', 'dropdown', { options: ['Stock review', 'Claim settlement', 'Scheme briefing'] }),
      fld('stock_days', 'Stock days', 'number'),
      fld('claims_pending', 'Claims pending', 'currency'),
      fld('notes', 'Notes', 'textarea'),
    ]),
  ],
  workflows: [
    wf('order', 'order', 'Order fulfilment', 'Order approval and dispatch tracking.', [
      ['DRAFT', 'Draft', 'neutral', 0, 0, 'initial'],
      ['SUBMITTED', 'Submitted', 'blue', 1, 0, undefined, 24],
      ['APPROVED', 'Approved', 'green', 2, 0],
      ['DISPATCHED', 'Dispatched', 'violet', 3, 0],
      ['DELIVERED', 'Delivered', 'teal', 4, 0, 'final'],
      ['REJECTED', 'Rejected', 'red', 1, 1, 'final'],
      ['CANCELLED', 'Cancelled', 'neutral', 2, 1, 'final'],
    ], [
      ['DRAFT', 'SUBMITTED', 'Submit', { gps: true }, true],
      ['SUBMITTED', 'APPROVED', 'Approve'],
      ['SUBMITTED', 'REJECTED', 'Reject', { comment: true }],
      ['APPROVED', 'DISPATCHED', 'Dispatch'],
      ['DISPATCHED', 'DELIVERED', 'Confirm delivery', { signature: true, photo: true }],
      ['DRAFT', 'CANCELLED', 'Cancel', { comment: true }],
    ]),
  ],
  roleTemplates: roles('National Sales Head', 'Zonal Manager', 'Area Sales Manager', 'Sales Executive', {
    name: 'Distributor Coordinator',
    description: 'Works distributor points across assigned territories.',
    perms: [...FIELD_PERMS, ...ent(['distributor', 'order'], ['view', 'create', 'edit'])],
  }, ['order', 'shelf_audit', 'distributor']),
  kpis: [
    kpi('outlet_coverage', 'Outlet coverage', 'Unique outlets visited ÷ outlets in scope', '%', 85),
    kpi('productive_calls', 'Productive calls', 'Visits with an order ÷ completed visits', '%', 60),
    kpi('lines_per_call', 'Lines per call', 'Order lines ÷ productive calls', 'count', 4),
    kpi('order_value', 'Secondary order value', 'Σ order value in period', 'INR'),
    kpi('abc_compliance', 'A/B/C frequency compliance', 'Outlets meeting class visit norm ÷ outlets', '%', 80),
    kpi('shelf_compliance', 'Shelf compliance', 'Audits with stock in & ≥ target facings ÷ audits', '%', 75),
  ],
  features: ['Outlet universe', 'A/B/C coverage frequency', 'Offline order capture', 'Stock / facing / competitor shelf feedback with photos', 'Distributor activity log'],
  industryReports: ['RPT-30', 'RPT-31', 'RPT-32'],
  visitOutcomes: ['Order taken', 'No order – stock sufficient', 'Collection done', 'Merchandising done', 'Shop closed', 'Owner not available'],
};

/* ============================== PHARMA ============================== */
const PHARMA_TYPES = ['Doctor', 'Chemist', 'Stockist'];
const BRANDS = ['Cardiomax 10', 'Glucofit SR', 'Neurovit Plus', 'Paedikof Syrup', 'Osteocal D3', 'Dermasoft Gel'];
const pharma: Blueprint = {
  code: 'PHARMA',
  name: 'Pharma & Medical Devices',
  industry: 'Pharma & Medical Devices',
  fit: 'Strong Fit',
  description: 'HCP directory, class-wise call frequency norms, product detailing & e-call reports, sample distribution tracking, joint field work with managers.',
  icon: 'Pill',
  version: '2.4.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Doctor', customers: 'Doctors', visit: 'Call', visits: 'Calls' },
  levels: { ORG_REPORTING: ['National', 'Region', 'Headquarter', 'Territory'], TERRITORY: ['Country', 'State', 'City', 'Territory'] },
  customerTypes: PHARMA_TYPES,
  entities: [
    entity('customer', 'Doctor', 'Doctors', 'Stethoscope', 'HCP directory — doctors, chemists and stockists.', [
      ...customerSystemFields(PHARMA_TYPES),
      fld('specialty', 'Specialty', 'dropdown', { options: ['General Physician', 'Cardiologist', 'Diabetologist', 'Paediatrician', 'Gynaecologist', 'Orthopaedic', 'Dermatologist'], showInList: true, visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Doctor' } }),
      fld('qualification', 'Qualification', 'text', { visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Doctor' } }),
      fld('registration_no', 'Medical registration no.', 'text', { visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Doctor' } }),
      fld('clinic_timings', 'Clinic timings', 'text'),
      fld('rx_potential', 'Rx potential', 'dropdown', { options: ['High', 'Medium', 'Low'] }),
      fld('drug_license_no', 'Drug licence no.', 'text', { visibleIf: { fieldKey: 'type', operator: 'in', value: ['Chemist', 'Stockist'] } }),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('product', 'Product', 'Products', 'Package', 'Brand catalogue used in detailing and samples.', [
      fld('brand', 'Brand', 'text', { required: true, showInList: true }),
      fld('molecule', 'Molecule', 'text', { showInList: true }),
      fld('pack', 'Pack', 'text'),
      fld('mrp', 'MRP', 'currency'),
      fld('therapy_area', 'Therapy area', 'dropdown', { options: ['Cardiology', 'Diabetology', 'Neurology', 'Paediatrics', 'Orthopaedics', 'Dermatology'], showInList: true }),
    ], { linkToTerritory: false }),
    entity('sample_issue', 'Sample Issue', 'Sample Distribution', 'Gift', 'Physician sample distribution with acknowledgement.', [
      fld('doctor', 'Doctor', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('product', 'Product', 'dropdown', { required: true, options: BRANDS, showInList: true }),
      fld('batch_no', 'Batch no.', 'text', { required: true }),
      fld('quantity', 'Quantity', 'number', { required: true, min: 1, max: 20, showInList: true }),
      fld('issue_date', 'Issue date', 'date', { required: true, showInList: true }),
      fld('acknowledgement', 'Doctor acknowledgement', 'signature', { required: true }),
    ], { workflowKey: 'sample_issue' }),
  ],
  forms: [
    form('ecall_report', 'e-Call Report (Detailing)', 'VISIT', 'Product detailing, samples and doctor feedback per call.', [
      fld('products_detailed', 'Products detailed', 'multiselect', { required: true, options: BRANDS }),
      fld('key_message', 'Key message delivered', 'dropdown', { options: ['Efficacy', 'Safety profile', 'Dosage convenience', 'New indication', 'Patient support programme'] }),
      fld('samples_given', 'Samples given?', 'checkbox'),
      fld('sample_qty', 'Sample quantity', 'number', { min: 1, max: 20, required: true, visibleIf: { fieldKey: 'samples_given', operator: 'eq', value: true } }),
      fld('doctor_feedback', 'Doctor feedback', 'dropdown', { required: true, options: ['Positive', 'Neutral', 'Needs follow-up'] }),
      fld('rx_commitment', 'Rx commitment (per week)', 'number', { min: 0 }),
      fld('joint_work', 'Joint work with manager', 'checkbox'),
      fld('next_call_objective', 'Next call objective', 'textarea'),
      fld('doctor_signature', 'Doctor signature (sample receipt)', 'signature', { required: true, visibleIf: { fieldKey: 'samples_given', operator: 'eq', value: true } }),
    ]),
    form('sample_issue', 'Sample Distribution', 'ENTITY', 'Issue samples with batch traceability.', [
      fld('product', 'Product', 'dropdown', { required: true, options: BRANDS }),
      fld('batch_no', 'Batch no.', 'text', { required: true }),
      fld('quantity', 'Quantity', 'number', { required: true, min: 1, max: 20 }),
      fld('acknowledgement', 'Doctor acknowledgement', 'signature', { required: true }),
    ], { entityKey: 'sample_issue' }),
    form('chemist_stock', 'Chemist Stock Check', 'SURVEY', 'Brand availability at chemist counters.', [
      fld('brands_available', 'Brands available', 'multiselect', { options: BRANDS }),
      fld('out_of_stock', 'Out-of-stock brands', 'multiselect', { options: BRANDS }),
      fld('counter_photo', 'Counter photo', 'photo'),
    ]),
  ],
  workflows: [
    wf('sample_issue', 'sample_issue', 'Sample request & issue', 'Sample requests approved before dispatch; acknowledgement closes the loop.', [
      ['REQUESTED', 'Requested', 'neutral', 0, 0, 'initial'],
      ['APPROVED', 'Approved', 'green', 1, 0],
      ['DISPATCHED', 'Dispatched', 'violet', 2, 0],
      ['ACKNOWLEDGED', 'Acknowledged', 'teal', 3, 0, 'final'],
      ['REJECTED', 'Rejected', 'red', 1, 1, 'final'],
    ], [
      ['REQUESTED', 'APPROVED', 'Approve', {}, true],
      ['REQUESTED', 'REJECTED', 'Reject', { comment: true }],
      ['APPROVED', 'DISPATCHED', 'Dispatch'],
      ['DISPATCHED', 'ACKNOWLEDGED', 'Acknowledge', { signature: true, gps: true }],
    ]),
  ],
  roleTemplates: roles('National Sales Manager', 'Regional Manager', 'Area Business Manager', 'Medical Representative', {
    name: 'Sample Store Admin',
    description: 'Manages sample inventory across territories.',
    perms: ['portal.employee.access', 'notify.center.view', ...ent(['sample_issue', 'product'], ['view', 'create', 'edit'])],
  }, ['product', 'sample_issue']),
  kpis: [
    kpi('call_average', 'Call average', 'Doctor calls ÷ field working days', 'count', 11),
    kpi('doctor_coverage', 'Doctor coverage', 'Doctors called at least once ÷ doctors in list', '%', 90),
    kpi('frequency_compliance', 'Class-wise frequency compliance', 'Doctors meeting A/B/C call norm ÷ doctors', '%', 80),
    kpi('samples_distributed', 'Samples distributed', 'Σ sample units issued', 'count'),
    kpi('joint_work_days', 'Joint field work days', 'Days with manager joint calls', 'count', 6),
  ],
  features: ['HCP directory', 'Class-wise call frequency norms', 'Product detailing & e-call reports', 'Sample distribution tracking', 'Joint field work with managers'],
  industryReports: ['RPT-33', 'RPT-34', 'RPT-35'],
  visitOutcomes: ['Detailed – positive', 'Detailed – neutral', 'Sample given', 'Doctor unavailable', 'Chemist stock checked', 'Follow-up required'],
};

/* ============================== ENGINEERING SERVICES ============================== */
const ENG_TYPES = ['Factory', 'Commercial Building', 'Hospital', 'Data Centre', 'Residential Complex'];
const engineering: Blueprint = {
  code: 'ENG_SERVICE',
  name: 'Engineering & Maintenance Services',
  industry: 'Engineering & Maintenance Services',
  fit: 'Strong Fit',
  description: 'Asset register with QR codes, service requests, travel/start/hold/complete work order states, dynamic checklists, before/after photos, customer signature, PM schedules, SLA timers.',
  icon: 'Wrench',
  version: '2.2.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Site', customers: 'Sites', visit: 'Work Order', visits: 'Work Orders' },
  levels: { ORG_REPORTING: ['National', 'Region', 'Branch', 'Cluster'], TERRITORY: ['Country', 'State', 'City', 'Cluster'] },
  customerTypes: ENG_TYPES,
  entities: [
    entity('customer', 'Site', 'Sites', 'Building2', 'Customer sites under AMC / service contract.', [
      ...customerSystemFields(ENG_TYPES),
      fld('amc_contract', 'AMC contract', 'dropdown', { options: ['Comprehensive', 'Non-comprehensive', 'None'], showInList: true }),
      fld('amc_expiry', 'AMC expiry', 'date'),
      fld('site_incharge', 'Site in-charge', 'text'),
      fld('access_instructions', 'Access instructions', 'textarea'),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('asset', 'Asset', 'Asset Register', 'QrCode', 'Installed equipment with QR tags and PM history.', [
      fld('asset_tag', 'Asset QR tag', 'qr', { required: true, unique: true, showInList: true }),
      fld('category', 'Category', 'dropdown', { required: true, options: ['Chiller', 'DG Set', 'Elevator', 'UPS', 'HVAC'], showInList: true }),
      fld('model', 'Model', 'text', { showInList: true }),
      fld('serial_no', 'Serial no.', 'text'),
      fld('site', 'Site', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('install_date', 'Install date', 'date'),
      fld('warranty_till', 'Warranty till', 'date'),
      fld('last_pm_date', 'Last PM date', 'date', { showInList: true }),
    ], { hasLocation: true, relationships: [{ id: 'rel_asset_site', key: 'site', label: 'Site', targetEntityKey: 'customer', cardinality: 'MANY_TO_ONE' }] }),
    entity('service_request', 'Service Request', 'Service Requests', 'LifeBuoy', 'Customer-raised breakdown or service requests.', [
      fld('asset', 'Asset', 'reference', { required: true, referenceEntity: 'asset', showInList: true }),
      fld('issue_type', 'Issue type', 'dropdown', { options: ['Breakdown', 'Noise / vibration', 'Leakage', 'Performance', 'Other'], showInList: true }),
      fld('priority', 'Priority', 'dropdown', { required: true, options: ['P1', 'P2', 'P3', 'P4'], showInList: true }),
      fld('reported_by', 'Reported by', 'text'),
      fld('description', 'Description', 'textarea', { required: true }),
    ], { workflowKey: 'service_request' }),
    entity('work_order', 'Work Order', 'Work Orders', 'ClipboardList', 'PM and breakdown jobs with SLA timers.', [
      fld('wo_no', 'WO no.', 'text', { required: true, showInList: true }),
      fld('asset', 'Asset', 'reference', { required: true, referenceEntity: 'asset', showInList: true }),
      fld('wo_type', 'Type', 'dropdown', { required: true, options: ['Preventive maintenance', 'Breakdown', 'Installation'], showInList: true }),
      fld('scheduled_date', 'Scheduled date', 'date', { required: true, showInList: true }),
      fld('sla_due', 'SLA due', 'date'),
    ], { workflowKey: 'work_order' }),
  ],
  forms: [
    form('wo_completion', 'Work Order Completion Checklist', 'VISIT', 'Asset scan, before/after photos, checklist and customer sign-off.', [
      fld('asset_scan', 'Scan asset QR', 'qr', { required: true }),
      fld('before_photo', 'Before photo', 'photo', { required: true }),
      fld('checklist', 'Checklist completed', 'multiselect', { required: true, options: ['Power supply verified', 'Safety lockout applied', 'Filters cleaned', 'Parameters within range', 'Area cleaned after work'] }),
      fld('fault_found', 'Fault found', 'dropdown', { options: ['No fault', 'Fixed on site', 'Parts awaited', 'Needs specialist'] }),
      fld('hold_reason', 'Hold reason', 'textarea', { required: true, visibleIf: { fieldKey: 'fault_found', operator: 'in', value: ['Parts awaited', 'Needs specialist'] } }),
      fld('parts_used', 'Parts used', 'textarea'),
      fld('after_photo', 'After photo', 'photo', { required: true }),
      fld('customer_rating', 'Customer rating', 'rating', { max: 5 }),
      fld('customer_signature', 'Customer signature', 'signature', { required: true }),
    ]),
    form('pm_checklist', 'Preventive Maintenance Checklist', 'INSPECTION', 'Scheduled PM checklist per asset category.', [
      fld('asset_scan', 'Scan asset QR', 'qr', { required: true }),
      fld('readings', 'Key readings', 'textarea'),
      fld('pm_items', 'PM items done', 'multiselect', { options: ['Lubrication', 'Belt check', 'Electrical tightening', 'Filter change', 'Calibration'] }),
      fld('next_pm_date', 'Next PM date', 'date'),
    ], { entityKey: 'asset' }),
    form('service_request_intake', 'Service Request Intake', 'ENTITY', 'Helpdesk / field intake of service requests.', [
      fld('issue_type', 'Issue type', 'dropdown', { required: true, options: ['Breakdown', 'Noise / vibration', 'Leakage', 'Performance', 'Other'] }),
      fld('priority', 'Priority', 'dropdown', { required: true, options: ['P1', 'P2', 'P3', 'P4'] }),
      fld('description', 'Description', 'textarea', { required: true }),
      fld('photo', 'Photo', 'photo'),
    ], { entityKey: 'service_request' }),
  ],
  workflows: [
    wf('work_order', 'work_order', 'Work order execution', 'Travel / start / hold / complete with SLA timers and mandatory evidence.', [
      ['ASSIGNED', 'Assigned', 'neutral', 0, 0, 'initial', 4],
      ['TRAVEL', 'Travelling', 'sky', 1, 0],
      ['STARTED', 'Started', 'violet', 2, 0, undefined, 8],
      ['ON_HOLD', 'On hold', 'amber', 2, 1],
      ['COMPLETED', 'Completed', 'green', 3, 0],
      ['CLOSED', 'Closed', 'teal', 4, 0, 'final'],
    ], [
      ['ASSIGNED', 'TRAVEL', 'Start travel', { gps: true }],
      ['TRAVEL', 'STARTED', 'Start work', { gps: true, photo: true }],
      ['STARTED', 'ON_HOLD', 'Put on hold', { comment: true }],
      ['ON_HOLD', 'STARTED', 'Resume', { gps: true }],
      ['STARTED', 'COMPLETED', 'Complete', { photo: true, signature: true, formKey: 'wo_completion' }],
      ['COMPLETED', 'CLOSED', 'Close', {}, true],
    ]),
    wf('service_request', 'service_request', 'Service request triage', 'Helpdesk triage to work order creation.', [
      ['NEW', 'New', 'neutral', 0, 0, 'initial', 2],
      ['TRIAGED', 'Triaged', 'blue', 1, 0],
      ['WO_CREATED', 'WO created', 'violet', 2, 0],
      ['RESOLVED', 'Resolved', 'green', 3, 0, 'final'],
    ], [
      ['NEW', 'TRIAGED', 'Triage'],
      ['TRIAGED', 'WO_CREATED', 'Create work order'],
      ['WO_CREATED', 'RESOLVED', 'Resolve', { comment: true }],
    ]),
  ],
  roleTemplates: roles('Service Head', 'Regional Service Manager', 'Branch Service Supervisor', 'Field Engineer', {
    name: 'Helpdesk Coordinator',
    description: 'Logs service requests and dispatches engineers.',
    perms: ['portal.org.access', 'portal.employee.access', 'notify.center.view', 'customer.record.view', 'task.record.create', 'task.record.view', ...ent(['service_request', 'work_order', 'asset'], ['view', 'create', 'edit'])],
  }, ['asset', 'service_request', 'work_order']),
  kpis: [
    kpi('sla_compliance', 'SLA compliance', 'Work orders closed within SLA ÷ closed', '%', 95),
    kpi('mttr', 'Mean time to repair', 'Avg(completed − started) for breakdowns', 'hrs', 4),
    kpi('first_time_fix', 'First-time fix rate', 'Closed without hold ÷ closed', '%', 80),
    kpi('pm_compliance', 'PM schedule compliance', 'PMs done on schedule ÷ PMs due', '%', 92),
    kpi('open_work_orders', 'Open work orders', 'Work orders not closed', 'count'),
  ],
  features: ['Asset register with QR codes', 'Service requests', 'Travel / start / hold / complete work order states', 'Dynamic checklists', 'Before / after photos', 'Customer signature', 'PM schedules', 'SLA timers'],
  industryReports: ['RPT-36', 'RPT-37'],
  visitOutcomes: ['Resolved', 'Resolved – parts replaced', 'On hold – parts awaited', 'PM completed', 'Customer not available', 'Escalated'],
};

/* ============================== DEALER & DISTRIBUTION ============================== */
const DDM_TYPES = ['Distributor', 'Dealer', 'Sub-Dealer', 'Retailer'];
const ddm: Blueprint = {
  code: 'DDM',
  name: 'Dealer & Distribution Networks',
  industry: 'Dealer & Distribution Networks',
  fit: 'Strong Fit',
  description: 'Partner hierarchy (Distributor → Dealer → Retailer), enquiry capture & conversion, partner orders, collections & ageing tracking, partner self-service portal.',
  icon: 'Network',
  version: '1.8.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Dealer', customers: 'Dealers' },
  levels: { ORG_REPORTING: ['National', 'Region', 'Area', 'Territory'], TERRITORY: ['Country', 'State', 'District', 'Territory'] },
  customerTypes: DDM_TYPES,
  entities: [
    entity('customer', 'Dealer', 'Dealers', 'Store', 'Partner network: distributors, dealers, sub-dealers and retailers.', [
      ...customerSystemFields(DDM_TYPES),
      fld('parent_partner', 'Parent partner', 'reference', { referenceEntity: 'customer', helpText: 'Distributor → Dealer → Retailer chain' }),
      fld('credit_limit', 'Credit limit', 'currency'),
      fld('outstanding', 'Outstanding', 'currency', { showInList: true }),
      fld('portal_access', 'Partner portal access', 'checkbox'),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding', relationships: [{ id: 'rel_parent', key: 'parent_partner', label: 'Parent partner', targetEntityKey: 'customer', cardinality: 'MANY_TO_ONE' }] }),
    entity('enquiry', 'Enquiry', 'Enquiries', 'MessageSquare', 'Leads captured in the field or via partners.', [
      fld('customer_name', 'Customer name', 'text', { required: true, showInList: true }),
      fld('phone', 'Phone', 'phone', { required: true }),
      fld('source', 'Source', 'dropdown', { options: ['Walk-in', 'Phone', 'Dealer referral', 'Campaign'], showInList: true }),
      fld('product_interest', 'Product interest', 'text', { showInList: true }),
      fld('expected_value', 'Expected value', 'currency', { showInList: true }),
      fld('follow_up_date', 'Follow-up date', 'date'),
    ], { workflowKey: 'enquiry' }),
    entity('collection', 'Collection', 'Collections', 'Wallet', 'Invoice collections and ageing buckets.', [
      fld('dealer', 'Dealer', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('invoice_no', 'Invoice no.', 'text', { required: true, showInList: true }),
      fld('invoice_amount', 'Invoice amount', 'currency', { required: true }),
      fld('collected_amount', 'Collected amount', 'currency', { showInList: true }),
      fld('due_date', 'Due date', 'date'),
      fld('ageing_bucket', 'Ageing bucket', 'dropdown', { options: ['0–30', '31–60', '61–90', '90+'], showInList: true }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cheque', 'NEFT', 'UPI', 'Cash'] }),
    ]),
  ],
  forms: [
    form('dealer_visit', 'Dealer Visit Report', 'VISIT', 'Order, collection and scheme briefing at partner counters.', [
      fld('visit_purpose', 'Visit purpose', 'dropdown', { required: true, options: ['Order', 'Collection', 'Scheme briefing', 'Complaint'] }),
      fld('order_value', 'Order value', 'currency', { visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Order' } }),
      fld('collection_amount', 'Collection amount', 'currency', { visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Collection' } }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cheque', 'NEFT', 'UPI', 'Cash'], visibleIf: { fieldKey: 'collection_amount', operator: 'gt', value: 0 } }),
      fld('enquiries_captured', 'Enquiries captured', 'number', { min: 0 }),
      fld('display_photo', 'Display photo', 'photo'),
      fld('feedback', 'Partner feedback', 'textarea'),
    ]),
    form('enquiry_capture', 'Enquiry Capture', 'ENTITY', 'Quick enquiry capture with follow-up date.', [
      fld('customer_name', 'Customer name', 'text', { required: true }),
      fld('phone', 'Phone', 'phone', { required: true }),
      fld('source', 'Source', 'dropdown', { options: ['Walk-in', 'Phone', 'Dealer referral', 'Campaign'] }),
      fld('product_interest', 'Product interest', 'text'),
      fld('follow_up_date', 'Follow-up date', 'date'),
    ], { entityKey: 'enquiry' }),
    form('collection_receipt', 'Collection Receipt', 'ENTITY', 'Collection with mode and receipt photo.', [
      fld('invoice_no', 'Invoice no.', 'text', { required: true }),
      fld('collected_amount', 'Collected amount', 'currency', { required: true }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cheque', 'NEFT', 'UPI', 'Cash'] }),
      fld('receipt_photo', 'Receipt photo', 'photo', { required: true }),
    ], { entityKey: 'collection' }),
  ],
  workflows: [
    wf('enquiry', 'enquiry', 'Enquiry conversion', 'Enquiry funnel through to conversion.', [
      ['NEW', 'New', 'neutral', 0, 0, 'initial', 24],
      ['CONTACTED', 'Contacted', 'sky', 1, 0],
      ['QUALIFIED', 'Qualified', 'blue', 2, 0],
      ['CONVERTED', 'Converted', 'green', 3, 0, 'final'],
      ['LOST', 'Lost', 'red', 2, 1, 'final'],
    ], [
      ['NEW', 'CONTACTED', 'Contact'],
      ['CONTACTED', 'QUALIFIED', 'Qualify'],
      ['QUALIFIED', 'CONVERTED', 'Convert'],
      ['CONTACTED', 'LOST', 'Mark lost', { comment: true }],
      ['QUALIFIED', 'LOST', 'Mark lost', { comment: true }],
    ]),
  ],
  roleTemplates: roles('Channel Sales Head', 'Regional Channel Manager', 'Area Channel Manager', 'Territory Sales Officer', {
    name: 'Collection Executive',
    description: 'Follows up invoices and collections across territories.',
    perms: [...FIELD_PERMS, ...ent(['collection'], ['view', 'create', 'edit'])],
  }, ['enquiry', 'collection']),
  kpis: [
    kpi('enquiry_conversion', 'Enquiry conversion', 'Converted ÷ total enquiries', '%', 25),
    kpi('collection_efficiency', 'Collection efficiency', 'Collected ÷ due in period', '%', 90),
    kpi('overdue_60', 'Overdue > 60 days', 'Σ outstanding in 61+ buckets', 'INR'),
    kpi('partner_order_value', 'Partner order value', 'Σ partner orders', 'INR'),
  ],
  features: ['Partner hierarchy (Distributor → Dealer → Retailer)', 'Enquiry capture & conversion', 'Partner orders', 'Collections & ageing tracking', 'Partner self-service portal'],
  industryReports: ['RPT-38', 'RPT-39'],
  visitOutcomes: ['Order booked', 'Collection received', 'Enquiry captured', 'Scheme briefed', 'Complaint logged', 'Dealer unavailable'],
};

/* ============================== MANUFACTURING QUALITY & SAFETY ============================== */
const MFG_TYPES = ['Own Plant', 'Supplier', 'Contract Site'];
const manufacturing: Blueprint = {
  code: 'MFG_QUALITY',
  name: 'Manufacturing Quality & Safety',
  industry: 'Manufacturing Quality & Safety',
  fit: 'Good Fit',
  description: 'Inspection plans via beat plans, weighted checklist scoring, pass/fail findings with severity, automated corrective-action task generation.',
  icon: 'Factory',
  version: '1.5.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Plant', customers: 'Plants', visit: 'Inspection', visits: 'Inspections' },
  levels: { ORG_REPORTING: ['Corporate', 'Business Unit', 'Plant Cluster', 'Inspection Zone'], TERRITORY: ['Country', 'State', 'Industrial Area', 'Zone'] },
  customerTypes: MFG_TYPES,
  entities: [
    entity('customer', 'Plant', 'Plants', 'Factory', 'Own plants, suppliers and contract sites under inspection.', [
      ...customerSystemFields(MFG_TYPES),
      fld('iso_certified', 'ISO certified', 'checkbox'),
      fld('risk_rating', 'Risk rating', 'dropdown', { options: ['High', 'Medium', 'Low'], showInList: true }),
      fld('last_audit_score', 'Last audit score', 'number', { min: 0, max: 100 }),
      fld('supplier_code', 'Supplier code', 'text', { visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Supplier' } }),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('finding', 'Inspection Finding', 'Findings', 'ScanSearch', 'Pass/fail findings with severity.', [
      fld('plant', 'Plant', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('category', 'Category', 'dropdown', { options: ['Safety', 'Quality', 'Environment', '5S'], showInList: true }),
      fld('severity', 'Severity', 'dropdown', { required: true, options: ['Critical', 'Major', 'Minor', 'Observation'], showInList: true }),
      fld('result', 'Result', 'dropdown', { options: ['Pass', 'Fail'], showInList: true }),
      fld('description', 'Description', 'textarea', { required: true }),
      fld('photo', 'Evidence photo', 'photo'),
    ]),
    entity('capa', 'Corrective Action', 'CAPA', 'ShieldCheck', 'Corrective & preventive actions auto-generated from failed findings.', [
      fld('finding_ref', 'Finding ref.', 'text', { required: true, showInList: true }),
      fld('root_cause', 'Root cause', 'textarea'),
      fld('action_plan', 'Action plan', 'textarea', { required: true }),
      fld('owner', 'Owner', 'text', { showInList: true }),
      fld('due_date', 'Due date', 'date', { required: true, showInList: true }),
      fld('effectiveness_check', 'Effectiveness check', 'textarea'),
    ], { workflowKey: 'capa' }),
  ],
  forms: [
    form('weighted_inspection', 'Weighted Safety & Quality Inspection', 'VISIT', 'Weighted checklist scoring; critical findings raise CAPA tasks.', [
      fld('ppe_compliance', 'PPE compliance (weight 25%)', 'rating', { required: true, max: 5 }),
      fld('housekeeping', 'Housekeeping / 5S (20%)', 'rating', { required: true, max: 5 }),
      fld('machine_guarding', 'Machine guarding (25%)', 'rating', { required: true, max: 5 }),
      fld('fire_safety', 'Fire safety (15%)', 'rating', { required: true, max: 5 }),
      fld('quality_records', 'Quality records (15%)', 'rating', { required: true, max: 5 }),
      fld('overall_result', 'Overall result', 'dropdown', { required: true, options: ['Pass', 'Conditional pass', 'Fail'] }),
      fld('critical_finding', 'Critical finding?', 'checkbox'),
      fld('finding_description', 'Finding description', 'textarea', { required: true, visibleIf: { fieldKey: 'critical_finding', operator: 'eq', value: true } }),
      fld('finding_photo', 'Finding photo', 'photo', { required: true, visibleIf: { fieldKey: 'critical_finding', operator: 'eq', value: true } }),
      fld('inspector_signature', 'Inspector signature', 'signature', { required: true }),
    ]),
    form('finding_report', 'Finding Report', 'ENTITY', 'Standalone finding entry.', [
      fld('category', 'Category', 'dropdown', { options: ['Safety', 'Quality', 'Environment', '5S'] }),
      fld('severity', 'Severity', 'dropdown', { required: true, options: ['Critical', 'Major', 'Minor', 'Observation'] }),
      fld('description', 'Description', 'textarea', { required: true }),
      fld('photo', 'Evidence photo', 'photo'),
    ], { entityKey: 'finding' }),
  ],
  workflows: [
    wf('capa', 'capa', 'CAPA lifecycle', 'Corrective action closure with verification.', [
      ['OPEN', 'Open', 'red', 0, 0, 'initial', 72],
      ['ACTION_PLANNED', 'Action planned', 'amber', 1, 0],
      ['IMPLEMENTED', 'Implemented', 'blue', 2, 0],
      ['VERIFIED', 'Verified', 'green', 3, 0],
      ['CLOSED', 'Closed', 'teal', 4, 0, 'final'],
    ], [
      ['OPEN', 'ACTION_PLANNED', 'Plan action', { comment: true }],
      ['ACTION_PLANNED', 'IMPLEMENTED', 'Mark implemented', { photo: true }],
      ['IMPLEMENTED', 'VERIFIED', 'Verify', { photo: true, gps: true }],
      ['VERIFIED', 'CLOSED', 'Close', {}, true],
      ['VERIFIED', 'OPEN', 'Reopen', { comment: true }],
    ]),
  ],
  roleTemplates: roles('Quality Head', 'Business Unit QA Manager', 'Plant QA Lead', 'Inspector', {
    name: 'Supplier Quality Engineer',
    description: 'Audits supplier sites in assigned industrial areas.',
    perms: [...FIELD_PERMS, ...ent(['finding', 'capa'], ['view', 'create', 'edit'])],
  }, ['finding', 'capa']),
  kpis: [
    kpi('avg_inspection_score', 'Average inspection score', 'Weighted checklist score (0–100)', 'score', 85),
    kpi('pass_rate', 'Pass rate', 'Passed inspections ÷ inspections', '%', 90),
    kpi('open_capa', 'Open CAPA', 'CAPA not closed', 'count'),
    kpi('capa_on_time', 'CAPA closed on time', 'Closed by due date ÷ closed', '%', 85),
  ],
  features: ['Inspection plans via beat plans', 'Weighted checklist scoring', 'Pass / fail findings with severity', 'Automated corrective-action task generation'],
  industryReports: ['RPT-40', 'RPT-41'],
  visitOutcomes: ['Passed', 'Passed with observations', 'Failed – CAPA raised', 'Conditional pass', 'Site not ready'],
};

/* ============================== AGRI-INPUTS ============================== */
const AGRI_TYPES = ['Farmer', 'Progressive Farmer', 'Agri-Input Dealer', 'FPO'];
const agri: Blueprint = {
  code: 'AGRI',
  name: 'Agri-Inputs',
  industry: 'Agri-Inputs',
  fit: 'Strong Fit',
  description: 'Farmer demos & dealer visits with crop-stage tracking.',
  icon: 'Sprout',
  version: '1.3.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Farmer', customers: 'Farmers' },
  levels: { ORG_REPORTING: ['National', 'State', 'Region', 'Territory'], TERRITORY: ['Country', 'State', 'District', 'Taluka'] },
  customerTypes: AGRI_TYPES,
  entities: [
    entity('customer', 'Farmer', 'Farmers', 'Sprout', 'Farmers, progressive farmers, agri-input dealers and FPOs.', [
      ...customerSystemFields(AGRI_TYPES),
      fld('village', 'Village', 'text', { showInList: true }),
      fld('acreage', 'Acreage', 'number', { min: 0 }),
      fld('primary_crop', 'Primary crop', 'dropdown', { options: ['Cotton', 'Soybean', 'Sugarcane', 'Onion', 'Grapes', 'Wheat'], showInList: true }),
      fld('irrigation', 'Irrigation', 'dropdown', { options: ['Drip', 'Canal', 'Rainfed'] }),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('demo_plot', 'Demo Plot', 'Demo Plots', 'Wheat', 'Product demonstration plots with yield results.', [
      fld('farmer', 'Farmer', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('crop', 'Crop', 'dropdown', { options: ['Cotton', 'Soybean', 'Sugarcane', 'Onion', 'Grapes', 'Wheat'], showInList: true }),
      fld('product_used', 'Product used', 'text', { showInList: true }),
      fld('sowing_date', 'Sowing date', 'date'),
      fld('plot_area', 'Plot area (acres)', 'number'),
      fld('result_yield', 'Yield uplift (%)', 'number'),
      fld('photo', 'Plot photo', 'photo'),
    ], { workflowKey: 'demo_plot', hasLocation: true }),
  ],
  forms: [
    form('farmer_visit', 'Farmer Visit / Demo Report', 'VISIT', 'Demo set-up, observation and farmer meetings.', [
      fld('visit_type', 'Visit type', 'dropdown', { required: true, options: ['Demo set-up', 'Demo observation', 'Farmer meeting', 'Dealer visit'] }),
      fld('crop_stage', 'Crop stage', 'dropdown', { options: ['Sowing', 'Vegetative', 'Flowering', 'Harvest'] }),
      fld('attendees', 'Meeting attendees', 'number', { min: 1, visibleIf: { fieldKey: 'visit_type', operator: 'eq', value: 'Farmer meeting' } }),
      fld('product_recommended', 'Product recommended', 'text'),
      fld('demo_photo', 'Field photo', 'photo', { required: true }),
      fld('observation', 'Observation', 'textarea'),
      fld('farmer_signature', 'Farmer signature', 'signature'),
    ]),
  ],
  workflows: [
    wf('demo_plot', 'demo_plot', 'Demo plot lifecycle', 'Planned demo through harvest results.', [
      ['PLANNED', 'Planned', 'neutral', 0, 0, 'initial'],
      ['SOWN', 'Sown', 'sky', 1, 0],
      ['OBSERVED', 'Observed', 'blue', 2, 0],
      ['HARVESTED', 'Harvested', 'green', 3, 0],
      ['CLOSED', 'Closed', 'teal', 4, 0, 'final'],
    ], [
      ['PLANNED', 'SOWN', 'Record sowing', { photo: true, gps: true }],
      ['SOWN', 'OBSERVED', 'Record observation', { photo: true }],
      ['OBSERVED', 'HARVESTED', 'Record harvest', { photo: true, comment: true }],
      ['HARVESTED', 'CLOSED', 'Close'],
    ]),
  ],
  roleTemplates: roles('State Head', 'Regional Agronomist', 'Territory Manager', 'Field Officer', null, ['demo_plot']),
  kpis: [
    kpi('farmer_meetings', 'Farmer meetings', 'Meetings conducted', 'count', 20),
    kpi('demos_conducted', 'Demos conducted', 'Demo plots set up', 'count', 12),
    kpi('dealer_coverage', 'Dealer coverage', 'Dealers visited ÷ dealers', '%', 85),
    kpi('demo_conversion', 'Demo-to-sale conversion', 'Farmers buying after demo ÷ demo farmers', '%', 30),
  ],
  features: ['Farmer demos', 'Dealer visits', 'Crop-stage tracking', 'Farmer meetings'],
  industryReports: [],
  visitOutcomes: ['Demo set up', 'Observation recorded', 'Meeting conducted', 'Product recommended', 'Farmer unavailable'],
};

/* ============================== BFSI ============================== */
const BFSI_TYPES = ['New Lead', 'Existing Borrower', 'Collection Case'];
const bfsi: Blueprint = {
  code: 'BFSI',
  name: 'BFSI (Lending & Collections)',
  industry: 'BFSI',
  fit: 'Good Fit',
  description: 'Lead & collection visits with location proof.',
  icon: 'Landmark',
  version: '1.2.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Lead', customers: 'Leads', visit: 'Field Visit', visits: 'Field Visits' },
  levels: { ORG_REPORTING: ['Zone', 'Cluster', 'Branch', 'Unit'], TERRITORY: ['Country', 'State', 'City', 'PIN Cluster'] },
  customerTypes: BFSI_TYPES,
  entities: [
    entity('customer', 'Lead', 'Leads', 'UserSearch', 'Leads, borrowers and collection cases.', [
      ...customerSystemFields(BFSI_TYPES),
      fld('product', 'Product', 'dropdown', { options: ['Personal loan', 'Business loan', 'Gold loan', 'Two-wheeler loan', 'Microfinance'], showInList: true }),
      fld('loan_amount', 'Loan amount', 'currency'),
      fld('loan_account_no', 'Loan account no.', 'text', { visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Collection Case' } }),
      fld('dpd_bucket', 'DPD bucket', 'dropdown', { options: ['0–30', '31–60', '61–90', '90+'], visibleIf: { fieldKey: 'type', operator: 'eq', value: 'Collection Case' } }),
      fld('kyc_status', 'KYC status', 'dropdown', { options: ['Pending', 'Partial', 'Complete'] }),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('lead_application', 'Loan Application', 'Loan Applications', 'FileText', 'Applications sourced from field leads.', [
      fld('lead', 'Lead', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('product', 'Product', 'dropdown', { options: ['Personal loan', 'Business loan', 'Gold loan', 'Two-wheeler loan', 'Microfinance'], showInList: true }),
      fld('amount', 'Amount', 'currency', { required: true, showInList: true }),
      fld('documents', 'Documents collected', 'multiselect', { options: ['PAN', 'Aadhaar', 'Bank statement', 'Salary slip', 'ITR'] }),
    ], { workflowKey: 'lead_application' }),
    entity('collection', 'Collection', 'Collections', 'Wallet', 'EMI collections against loan accounts, by DPD / ageing bucket.', [
      fld('borrower', 'Borrower', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('loan_account_no', 'Loan account no.', 'text', { required: true, showInList: true }),
      fld('invoice_amount', 'Amount due', 'currency', { required: true }),
      fld('collected_amount', 'Collected amount', 'currency', { showInList: true }),
      fld('due_date', 'Due date', 'date'),
      fld('ageing_bucket', 'DPD bucket', 'dropdown', { options: ['0–30', '31–60', '61–90', '90+'], showInList: true }),
      fld('payment_mode', 'Payment mode', 'dropdown', { options: ['Cash', 'UPI', 'NEFT', 'Cheque'] }),
      fld('ptp_date', 'Promise-to-pay date', 'date'),
    ], { hasLocation: true }),
  ],
  forms: [
    form('lead_collection_visit', 'Lead / Collection Visit', 'VISIT', 'Lead meetings, document pickup and collections with location proof.', [
      fld('visit_purpose', 'Visit purpose', 'dropdown', { required: true, options: ['Lead meeting', 'Document pickup', 'Collection'] }),
      fld('interest_level', 'Interest level', 'dropdown', { options: ['Hot', 'Warm', 'Cold'], visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Lead meeting' } }),
      fld('documents_collected', 'Documents collected', 'multiselect', { options: ['PAN', 'Aadhaar', 'Bank statement', 'Salary slip', 'ITR'], visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Document pickup' } }),
      fld('amount_collected', 'Amount collected', 'currency', { visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Collection' } }),
      fld('ptp_date', 'Promise-to-pay date', 'date', { visibleIf: { fieldKey: 'visit_purpose', operator: 'eq', value: 'Collection' } }),
      fld('location_proof', 'Location proof photo', 'photo', { required: true }),
      fld('customer_signature', 'Customer signature', 'signature'),
    ]),
  ],
  workflows: [
    wf('lead_application', 'lead_application', 'Loan application', 'Lead to sanction pipeline.', [
      ['NEW', 'New', 'neutral', 0, 0, 'initial'],
      ['CONTACTED', 'Contacted', 'sky', 1, 0],
      ['DOCS_COLLECTED', 'Docs collected', 'blue', 2, 0],
      ['SUBMITTED', 'Submitted', 'violet', 3, 0, undefined, 72],
      ['SANCTIONED', 'Sanctioned', 'green', 4, 0, 'final'],
      ['REJECTED', 'Rejected', 'red', 4, 1, 'final'],
    ], [
      ['NEW', 'CONTACTED', 'Contact'],
      ['CONTACTED', 'DOCS_COLLECTED', 'Collect documents', { photo: true, gps: true }],
      ['DOCS_COLLECTED', 'SUBMITTED', 'Submit to credit', {}, true],
      ['SUBMITTED', 'SANCTIONED', 'Sanction'],
      ['SUBMITTED', 'REJECTED', 'Reject', { comment: true }],
    ]),
  ],
  roleTemplates: roles('Zonal Business Head', 'Cluster Manager', 'Branch Manager', 'Relationship Officer', {
    name: 'Collection Officer',
    description: 'Collection visits with location proof across PIN clusters.',
    perms: [...FIELD_PERMS, ...ent(['collection'], ['view', 'create', 'edit'])],
  }, ['lead_application', 'collection']),
  kpis: [
    kpi('leads_converted', 'Leads converted', 'Sanctioned ÷ leads', '%', 18),
    kpi('collection_efficiency', 'Collection efficiency', 'Collected ÷ due', '%', 92),
    kpi('ptp_kept', 'PTP kept', 'Promises kept ÷ promises', '%', 70),
    kpi('location_proof', 'Visits with location proof', 'Geo-verified visits ÷ visits', '%', 98),
  ],
  features: ['Lead visits with location proof', 'Collection visits & promise-to-pay', 'Document pickup'],
  industryReports: ['RPT-39'],
  visitOutcomes: ['Interested', 'Documents collected', 'Amount collected', 'Promise to pay', 'Not contactable', 'Refused'],
};

/* ============================== SECURITY SERVICES ============================== */
const SEC_TYPES = ['Corporate Office', 'Residential Society', 'Warehouse', 'Retail Mall', 'Industrial Site'];
const security: Blueprint = {
  code: 'SECURITY',
  name: 'Security Services',
  industry: 'Security Services',
  fit: 'Good Fit',
  description: 'Site attendance & patrol checklists with QR checkpoints.',
  icon: 'ShieldCheck',
  version: '1.1.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Patrol Site', customers: 'Patrol Sites', visit: 'Patrol', visits: 'Patrols' },
  levels: { ORG_REPORTING: ['Operations', 'Region', 'Branch', 'Site Group'], TERRITORY: ['Country', 'State', 'City', 'Zone'] },
  customerTypes: SEC_TYPES,
  entities: [
    entity('customer', 'Patrol Site', 'Patrol Sites', 'Shield', 'Guarded client sites.', [
      ...customerSystemFields(SEC_TYPES),
      fld('guards_deployed', 'Guards deployed', 'number', { showInList: true }),
      fld('shift_pattern', 'Shift pattern', 'dropdown', { options: ['8h × 3', '12h × 2'] }),
      fld('checkpoints', 'Checkpoints', 'number'),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('incident', 'Incident', 'Incidents', 'Siren', 'Security incidents raised during patrols.', [
      fld('site', 'Site', 'reference', { required: true, referenceEntity: 'customer', showInList: true }),
      fld('incident_type', 'Type', 'dropdown', { options: ['Theft', 'Fire', 'Trespass', 'Equipment', 'Other'], showInList: true }),
      fld('severity', 'Severity', 'dropdown', { options: ['High', 'Medium', 'Low'], showInList: true }),
      fld('description', 'Description', 'textarea', { required: true }),
      fld('photo', 'Photo', 'photo'),
    ], { workflowKey: 'incident' }),
  ],
  forms: [
    form('patrol_checklist', 'Patrol Checklist', 'VISIT', 'Checkpoint scans, guard presence and incident capture.', [
      fld('checkpoint_scan', 'Scan checkpoint QR', 'qr', { required: true }),
      fld('guards_present', 'Guards present', 'number', { required: true, min: 0 }),
      fld('uniform_ok', 'Uniform & grooming OK', 'checkbox'),
      fld('register_checked', 'Visitor register checked', 'checkbox'),
      fld('incident_observed', 'Incident observed?', 'checkbox'),
      fld('incident_details', 'Incident details', 'textarea', { required: true, visibleIf: { fieldKey: 'incident_observed', operator: 'eq', value: true } }),
      fld('incident_photo', 'Incident photo', 'photo', { visibleIf: { fieldKey: 'incident_observed', operator: 'eq', value: true } }),
      fld('supervisor_signature', 'Site supervisor signature', 'signature'),
    ]),
  ],
  workflows: [
    wf('incident', 'incident', 'Incident handling', 'Incident acknowledgement and resolution.', [
      ['REPORTED', 'Reported', 'red', 0, 0, 'initial', 1],
      ['ACKNOWLEDGED', 'Acknowledged', 'amber', 1, 0],
      ['INVESTIGATING', 'Investigating', 'blue', 2, 0],
      ['RESOLVED', 'Resolved', 'green', 3, 0],
      ['CLOSED', 'Closed', 'teal', 4, 0, 'final'],
    ], [
      ['REPORTED', 'ACKNOWLEDGED', 'Acknowledge'],
      ['ACKNOWLEDGED', 'INVESTIGATING', 'Investigate', { gps: true }],
      ['INVESTIGATING', 'RESOLVED', 'Resolve', { comment: true, photo: true }],
      ['RESOLVED', 'CLOSED', 'Close'],
    ]),
  ],
  roleTemplates: roles('Operations Head', 'Regional Operations Manager', 'Branch Manager', 'Patrol Supervisor', null, ['incident']),
  kpis: [
    kpi('patrol_completion', 'Patrol completion', 'Patrols completed ÷ planned', '%', 98),
    kpi('missed_checkpoints', 'Missed checkpoints', 'Checkpoints not scanned', 'count'),
    kpi('incidents', 'Incidents', 'Incidents reported', 'count'),
    kpi('guard_attendance', 'Guard attendance', 'Guards present ÷ deployed', '%', 97),
  ],
  features: ['Site attendance', 'Patrol checklists', 'QR checkpoints', 'Incident reporting'],
  industryReports: [],
  visitOutcomes: ['All clear', 'Observation logged', 'Incident reported', 'Guard absent', 'Site access denied'],
};

/* ============================== SURVEYS & FIELD OPERATIONS ============================== */
const SURVEY_TYPES = ['Modern Trade Store', 'General Trade Store', 'Pharmacy', 'Electronics Store', 'Household'];
const surveys: Blueprint = {
  code: 'SURVEY',
  name: 'Surveys & Field Operations',
  industry: 'Surveys & Field Operations',
  fit: 'Good Fit',
  description: 'Store merchandising audits and market surveys with QC review.',
  icon: 'ClipboardCheck',
  version: '1.4.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: { customer: 'Audit Store', customers: 'Audit Stores', visit: 'Audit', visits: 'Audits' },
  levels: { ORG_REPORTING: ['Project', 'Region', 'Cluster', 'Field Team'], TERRITORY: ['Country', 'State', 'City', 'Cluster'] },
  customerTypes: SURVEY_TYPES,
  entities: [
    entity('customer', 'Audit Store', 'Audit Stores', 'Store', 'Stores and households in the audit panel.', [
      ...customerSystemFields(SURVEY_TYPES),
      fld('store_chain', 'Store chain', 'text'),
      fld('store_size_sqft', 'Store size (sq ft)', 'number'),
      fld('audit_frequency', 'Audit frequency', 'dropdown', { options: ['Weekly', 'Fortnightly', 'Monthly'], showInList: true }),
    ], { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' }),
    entity('survey_response', 'Survey Response', 'Survey Responses', 'ListChecks', 'Questionnaire responses under QC.', [
      fld('respondent', 'Respondent', 'text', { showInList: true }),
      fld('questionnaire', 'Questionnaire', 'dropdown', { options: ['Brand awareness', 'Price perception', 'Shopper journey'], showInList: true }),
      fld('score', 'Score', 'number', { min: 0, max: 100, showInList: true }),
    ], { workflowKey: 'audit' }),
  ],
  forms: [
    form('merch_audit', 'Store Merchandising Audit', 'VISIT', 'Planogram, POSM and price compliance with photos.', [
      fld('planogram_compliant', 'Planogram compliant', 'dropdown', { required: true, options: ['Yes', 'Partial', 'No'] }),
      fld('compliance_pct', 'Compliance %', 'number', { min: 0, max: 100, visibleIf: { fieldKey: 'planogram_compliant', operator: 'eq', value: 'Partial' } }),
      fld('posm_present', 'POSM present', 'multiselect', { options: ['Standee', 'Shelf strip', 'Wobbler', 'Danglers'] }),
      fld('out_of_stock_skus', 'Out-of-stock SKUs', 'textarea'),
      fld('price_compliance', 'Price labels compliant', 'checkbox'),
      fld('shelf_photo', 'Shelf photo', 'photo', { required: true }),
      fld('manager_signature', 'Store manager signature', 'signature'),
    ]),
    form('market_survey', 'Market Survey Questionnaire', 'SURVEY', 'Shopper questionnaire.', [
      fld('respondent_age', 'Respondent age group', 'dropdown', { options: ['18–24', '25–34', '35–44', '45+'] }),
      fld('brand_aware', 'Aware of brand?', 'checkbox'),
      fld('brands_used', 'Brands used', 'multiselect', { options: ['Brand A', 'Brand B', 'Brand C', 'Other'] }),
      fld('satisfaction', 'Satisfaction', 'rating', { max: 5 }),
    ], { entityKey: 'survey_response' }),
  ],
  workflows: [
    wf('audit', 'survey_response', 'Audit QC', 'Audit submission with QC review and rework.', [
      ['SCHEDULED', 'Scheduled', 'neutral', 0, 0, 'initial'],
      ['IN_FIELD', 'In field', 'sky', 1, 0],
      ['SUBMITTED', 'Submitted', 'blue', 2, 0],
      ['QC_REVIEW', 'QC review', 'violet', 3, 0, undefined, 24],
      ['ACCEPTED', 'Accepted', 'green', 4, 0, 'final'],
      ['REWORK', 'Rework', 'amber', 3, 1],
    ], [
      ['SCHEDULED', 'IN_FIELD', 'Start audit', { gps: true }],
      ['IN_FIELD', 'SUBMITTED', 'Submit', { photo: true }],
      ['SUBMITTED', 'QC_REVIEW', 'Pick for QC'],
      ['QC_REVIEW', 'ACCEPTED', 'Accept'],
      ['QC_REVIEW', 'REWORK', 'Send for rework', { comment: true }],
      ['REWORK', 'IN_FIELD', 'Re-audit', { gps: true }],
    ]),
  ],
  roleTemplates: roles('Project Director', 'Regional Field Manager', 'Field Supervisor', 'Field Auditor', {
    name: 'QC Analyst',
    description: 'Reviews submitted audits across clusters.',
    perms: ['portal.org.access', 'portal.employee.access', 'notify.center.view', 'visit.record.view', 'report.standard.view', ...ent(['survey_response'], ['view', 'edit'])],
  }, ['survey_response']),
  kpis: [
    kpi('audits_completed', 'Audits completed', 'Audits submitted', 'count'),
    kpi('qc_pass_rate', 'QC pass rate', 'Accepted ÷ QC reviewed', '%', 92),
    kpi('avg_audit_score', 'Average audit score', 'Avg compliance %', 'score', 80),
    kpi('on_time_submission', 'On-time submission', 'Submitted same day ÷ audits', '%', 95),
  ],
  features: ['Store merchandising audits', 'Market surveys', 'QC review & rework'],
  industryReports: [],
  visitOutcomes: ['Audit completed', 'Partial audit', 'Store closed', 'Access denied', 'Re-audit required'],
};

export const BLUEPRINTS: Blueprint[] = [fmcg, pharma, engineering, ddm, manufacturing, agri, bfsi, security, surveys];

/** Blank-canvas defaults when Super Admin onboards a tenant without a blueprint. */
export const BLANK_BLUEPRINT: Blueprint = {
  code: 'BLANK',
  name: 'Blank canvas',
  industry: 'Custom',
  fit: 'Good Fit',
  description: 'Start with core modules only; define entities, forms and workflows from scratch.',
  icon: 'Square',
  version: '1.0.0',
  status: 'PUBLISHED',
  updatedAt: UPDATED,
  terminology: {},
  levels: { ORG_REPORTING: ['Head Office', 'Region', 'Area', 'Unit'], TERRITORY: ['Country', 'State', 'City', 'Beat'] },
  customerTypes: ['Customer', 'Partner'],
  entities: [entity('customer', 'Customer', 'Customers', 'Users', 'Core customer entity.', customerSystemFields(['Customer', 'Partner']), { isSystem: true, hasLocation: true, workflowKey: 'customer_onboarding' })],
  forms: [
    form('basic_visit', 'Basic Visit Report', 'VISIT', 'Minimal visit capture.', [
      fld('purpose', 'Purpose', 'dropdown', { required: true, options: ['Meeting', 'Follow-up', 'Delivery', 'Other'] }),
      fld('notes', 'Notes', 'textarea'),
      fld('photo', 'Photo', 'photo'),
    ]),
  ],
  workflows: [],
  roleTemplates: roles('Business Head', 'Regional Manager', 'Area Manager', 'Field Executive', null, []),
  kpis: [],
  features: ['Core modules only'],
  industryReports: [],
  visitOutcomes: ['Completed', 'Follow-up required', 'Customer unavailable'],
};

export function getBlueprint(code: string | null | undefined, list: Blueprint[] = BLUEPRINTS): Blueprint {
  return list.find((b) => b.code === code) ?? BLANK_BLUEPRINT;
}
