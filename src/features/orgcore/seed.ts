/**
 * Phase 7 master lists the screens read (PHASE7_CONTRACT §0: departments, designations, grades, customer types,
 * A/B/C classes, priorities, holiday types, verification and duplicate-override reasons, exit reasons). The backend
 * seed is the source; until `npm run gen:api` brings them in, the in-browser mock adds the lists that are missing from
 * the generated seed (a list present in the generated seed always wins).
 */
import type { SeedMasterList } from '@/api/generated/masters-seed';

type L = { en: string; hi: string; mr: string };
const v = (code: string, sort: number, labels: L, color?: string) => ({ code, sort, labels, ...(color ? { color } : {}) });

export const P7_MASTER_LISTS = {
  department: 'department',
  designation: 'designation',
  grade: 'grade',
  employmentType: 'employment_type',
  customerType: 'customer_type',
  customerCategory: 'customer_category',
  customerClass: 'customer_class',
  priority: 'priority',
  visitFrequency: 'visit_frequency',
  holidayType: 'holiday_type',
  verificationReason: 'verification_reason',
  duplicateOverrideReason: 'duplicate_override_reason',
  exitReason: 'exit_reason',
} as const;

export const P7_MASTER_SEED: SeedMasterList[] = [
  {
    key: 'department',
    labels: { en: 'Department', hi: 'विभाग', mr: 'विभाग' },
    values: [
      v('SALES', 1, { en: 'Sales', hi: 'बिक्री', mr: 'विक्री' }),
      v('MARKETING', 2, { en: 'Marketing', hi: 'विपणन', mr: 'विपणन' }),
      v('OPERATIONS', 3, { en: 'Operations', hi: 'संचालन', mr: 'कामकाज' }),
      v('SERVICE', 4, { en: 'Service', hi: 'सेवा', mr: 'सेवा' }),
      v('FINANCE', 5, { en: 'Finance', hi: 'वित्त', mr: 'वित्त' }),
      v('HR', 6, { en: 'Human resources', hi: 'मानव संसाधन', mr: 'मनुष्यबळ' }),
    ],
  },
  {
    key: 'designation',
    labels: { en: 'Designation', hi: 'पदनाम', mr: 'पद' },
    values: [
      v('SALES_EXECUTIVE', 1, { en: 'Sales executive', hi: 'बिक्री कार्यकारी', mr: 'विक्री अधिकारी' }),
      v('TERRITORY_MANAGER', 2, { en: 'Territory manager', hi: 'क्षेत्र प्रबंधक', mr: 'क्षेत्र व्यवस्थापक' }),
      v('AREA_MANAGER', 3, { en: 'Area manager', hi: 'एरिया प्रबंधक', mr: 'विभाग व्यवस्थापक' }),
      v('REGIONAL_MANAGER', 4, { en: 'Regional manager', hi: 'क्षेत्रीय प्रबंधक', mr: 'प्रादेशिक व्यवस्थापक' }),
      v('TECHNICIAN', 5, { en: 'Service technician', hi: 'सेवा तकनीशियन', mr: 'सेवा तंत्रज्ञ' }),
      v('ADMIN', 6, { en: 'Administrator', hi: 'प्रशासक', mr: 'प्रशासक' }),
    ],
  },
  {
    key: 'grade',
    labels: { en: 'Grade', hi: 'ग्रेड', mr: 'श्रेणी' },
    values: [
      v('G1', 1, { en: 'Grade 1', hi: 'ग्रेड 1', mr: 'श्रेणी 1' }),
      v('G2', 2, { en: 'Grade 2', hi: 'ग्रेड 2', mr: 'श्रेणी 2' }),
      v('G3', 3, { en: 'Grade 3', hi: 'ग्रेड 3', mr: 'श्रेणी 3' }),
      v('G4', 4, { en: 'Grade 4', hi: 'ग्रेड 4', mr: 'श्रेणी 4' }),
    ],
  },
  {
    key: 'employment_type',
    labels: { en: 'Employment type', hi: 'रोज़गार प्रकार', mr: 'नोकरीचा प्रकार' },
    values: [
      v('PERMANENT', 1, { en: 'Permanent', hi: 'स्थायी', mr: 'कायम' }),
      v('CONTRACT', 2, { en: 'Contract', hi: 'अनुबंध', mr: 'करार' }),
      v('INTERN', 3, { en: 'Intern', hi: 'प्रशिक्षु', mr: 'प्रशिक्षणार्थी' }),
    ],
  },
  {
    key: 'customer_type',
    labels: { en: 'Customer type', hi: 'ग्राहक प्रकार', mr: 'ग्राहक प्रकार' },
    values: [
      v('RETAILER', 1, { en: 'Retailer', hi: 'खुदरा विक्रेता', mr: 'किरकोळ विक्रेता' }),
      v('DISTRIBUTOR', 2, { en: 'Distributor', hi: 'वितरक', mr: 'वितरक' }),
      v('WHOLESALER', 3, { en: 'Wholesaler', hi: 'थोक विक्रेता', mr: 'घाऊक विक्रेता' }),
      v('INSTITUTION', 4, { en: 'Institution', hi: 'संस्थान', mr: 'संस्था' }),
      v('OTHER', 5, { en: 'Other', hi: 'अन्य', mr: 'इतर' }),
    ],
  },
  {
    key: 'customer_class',
    labels: { en: 'Customer class', hi: 'ग्राहक वर्ग', mr: 'ग्राहक वर्ग' },
    values: [
      v('A', 1, { en: 'Class A', hi: 'वर्ग A', mr: 'वर्ग A' }, '#0F766E'),
      v('B', 2, { en: 'Class B', hi: 'वर्ग B', mr: 'वर्ग B' }, '#2563EB'),
      v('C', 3, { en: 'Class C', hi: 'वर्ग C', mr: 'वर्ग C' }, '#64748B'),
    ],
  },
  {
    key: 'priority',
    labels: { en: 'Priority', hi: 'प्राथमिकता', mr: 'प्राधान्य' },
    values: [
      v('HIGH', 1, { en: 'High', hi: 'उच्च', mr: 'उच्च' }, '#B91C1C'),
      v('MEDIUM', 2, { en: 'Medium', hi: 'मध्यम', mr: 'मध्यम' }, '#B45309'),
      v('LOW', 3, { en: 'Low', hi: 'निम्न', mr: 'कमी' }, '#475569'),
    ],
  },
  {
    key: 'holiday_type',
    labels: { en: 'Holiday type', hi: 'अवकाश प्रकार', mr: 'सुट्टीचा प्रकार' },
    values: [
      v('NATIONAL', 1, { en: 'National', hi: 'राष्ट्रीय', mr: 'राष्ट्रीय' }),
      v('REGIONAL', 2, { en: 'Regional', hi: 'क्षेत्रीय', mr: 'प्रादेशिक' }),
      v('FESTIVAL', 3, { en: 'Festival', hi: 'त्योहार', mr: 'सण' }),
      v('COMPANY', 4, { en: 'Company', hi: 'कंपनी', mr: 'कंपनी' }),
    ],
  },
  {
    key: 'verification_reason',
    labels: { en: 'Verification rejection reason', hi: 'सत्यापन अस्वीकृति कारण', mr: 'पडताळणी नाकारण्याचे कारण' },
    values: [
      v('WRONG_LOCATION', 1, { en: 'Wrong location', hi: 'गलत स्थान', mr: 'चुकीचे ठिकाण' }),
      v('INCOMPLETE', 2, { en: 'Incomplete details', hi: 'अधूरी जानकारी', mr: 'अपूर्ण माहिती' }),
      v('DUPLICATE', 3, { en: 'Duplicate', hi: 'डुप्लिकेट', mr: 'दुहेरी नोंद' }),
      v('NOT_FOUND', 4, { en: 'Does not exist', hi: 'मौजूद नहीं', mr: 'अस्तित्वात नाही' }),
    ],
  },
  {
    key: 'duplicate_override_reason',
    labels: { en: 'Duplicate override reason', hi: 'डुप्लिकेट ओवरराइड कारण', mr: 'दुहेरी नोंद असूनही तयार करण्याचे कारण' },
    values: [
      v('DIFFERENT_BRANCH', 1, { en: 'Different branch of the same business', hi: 'उसी व्यवसाय की अलग शाखा', mr: 'त्याच व्यवसायाची वेगळी शाखा' }),
      v('SAME_BUILDING', 2, { en: 'Different business in the same building', hi: 'उसी इमारत में अलग व्यवसाय', mr: 'त्याच इमारतीत वेगळा व्यवसाय' }),
      v('NEW_OWNER', 3, { en: 'New owner', hi: 'नया मालिक', mr: 'नवीन मालक' }),
      v('OTHER', 4, { en: 'Other', hi: 'अन्य', mr: 'इतर' }),
    ],
  },
  {
    key: 'exit_reason',
    labels: { en: 'Exit reason', hi: 'निकास कारण', mr: 'बाहेर पडण्याचे कारण' },
    values: [
      v('RESIGNED', 1, { en: 'Resigned', hi: 'इस्तीफ़ा', mr: 'राजीनामा' }),
      v('TERMINATED', 2, { en: 'Terminated', hi: 'सेवा समाप्त', mr: 'सेवा समाप्त' }),
      v('RETIRED', 3, { en: 'Retired', hi: 'सेवानिवृत्त', mr: 'निवृत्त' }),
      v('CONTRACT_END', 4, { en: 'Contract ended', hi: 'अनुबंध समाप्त', mr: 'करार संपला' }),
      v('OTHER', 5, { en: 'Other', hi: 'अन्य', mr: 'इतर' }),
    ],
  },
];

/** The generated seed plus the Phase 7 lists it does not have yet. */
export function withP7Masters<T extends { key: string }>(generated: readonly T[]): (T | SeedMasterList)[] {
  const have = new Set(generated.map((l) => l.key));
  return [...generated, ...P7_MASTER_SEED.filter((l) => !have.has(l.key))];
}
