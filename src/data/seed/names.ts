import type { Rng } from '@/lib/random';

export const FIRST_NAMES = [
  'Aarav', 'Priya', 'Rohan', 'Sneha', 'Vikram', 'Ananya', 'Rahul', 'Kavya', 'Amit', 'Pooja', 'Suresh', 'Neha', 'Karan', 'Divya',
  'Arjun', 'Meera', 'Sanjay', 'Isha', 'Nikhil', 'Ritu', 'Manoj', 'Shreya', 'Deepak', 'Aditi', 'Rajesh', 'Swati', 'Harish', 'Nisha',
  'Varun', 'Tanvi', 'Gaurav', 'Pallavi', 'Sachin', 'Anjali', 'Mahesh', 'Kirti', 'Ashwin', 'Lakshmi', 'Imran', 'Farah', 'Joseph',
  'Sunita', 'Prakash', 'Revathi', 'Abhishek', 'Komal', 'Yogesh', 'Bhavana', 'Siddharth', 'Aparna',
];

export const LAST_NAMES = [
  'Deshmukh', 'Sharma', 'Patil', 'Iyer', 'Kulkarni', 'Reddy', 'Nair', 'Joshi', 'Gupta', 'Shinde', 'Menon', 'Rao', 'Pawar',
  'Mehta', 'Khan', 'Fernandes', 'Bhosale', 'Agarwal', 'Pillai', 'Chavan', 'Verma', 'Kamath', 'Jadhav', 'Saxena', 'Naidu',
  'Gokhale', 'Banerjee', 'Hegde', 'More', 'Thakur',
];

const SHOP_PREFIX = ['Shree', 'Sai', 'Jai', 'New', 'Om', 'Laxmi', 'Balaji', 'Ganesh', 'Mahalaxmi', 'Siddhi', 'Annapurna', 'Royal', 'Krishna', 'Saraswati', 'Navkar', 'Mangal'];
const PLACE_PREFIX = ['Sahyadri', 'Deccan', 'Western', 'Omkar', 'Prime', 'Vertex', 'Supreme', 'Lotus', 'Silverline', 'Meridian', 'Highland', 'Riverside', 'Crescent', 'Pinnacle'];

export function personName(rng: Rng): string {
  return `${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
}

/** Industry-flavoured customer names (fictional). */
export function customerName(rng: Rng, blueprintCode: string | null, type: string): string {
  switch (blueprintCode) {
    case 'FMCG': {
      if (type === 'Chemist') return `${rng.pick(SHOP_PREFIX)} Medical & General Stores`;
      if (type === 'Supermarket' || type === 'Modern Trade') return `${rng.pick(SHOP_PREFIX)} ${rng.pick(['Super Market', 'Hypermart', 'Fresh Mart', 'Daily Needs'])}`;
      if (type === 'Wholesaler') return `${rng.pick(LAST_NAMES)} ${rng.pick(['Traders', 'Wholesale', 'Distributors'])}`;
      if (type === 'Paan Plus') return `${rng.pick(SHOP_PREFIX)} Paan Corner`;
      return `${rng.pick(SHOP_PREFIX)} ${rng.pick(['Kirana', 'General Stores', 'Provision Stores', 'Kirana Bhandar'])}`;
    }
    case 'PHARMA':
      if (type === 'Doctor') return `Dr. ${rng.pick(FIRST_NAMES)} ${rng.pick(LAST_NAMES)}`;
      if (type === 'Chemist') return `${rng.pick(SHOP_PREFIX)} Medicals`;
      return `${rng.pick(LAST_NAMES)} Pharma Distributors`;
    case 'ENG_SERVICE':
      return `${rng.pick(PLACE_PREFIX)} ${type === 'Hospital' ? 'Multispeciality Hospital' : type === 'Data Centre' ? 'Data Centre' : type === 'Residential Complex' ? 'Residency' : type === 'Factory' ? 'Auto Components' : 'Business Park'}`;
    case 'DDM':
      return `${rng.pick(LAST_NAMES)} ${type === 'Distributor' ? 'Distributors' : rng.pick(['Agencies', 'Traders', 'Enterprises', 'Hardware & Electricals'])}`;
    case 'MFG_QUALITY':
      return `${rng.pick(PLACE_PREFIX)} ${type === 'Supplier' ? rng.pick(['Castings', 'Polymers', 'Fasteners', 'Precision Tools']) : type === 'Own Plant' ? `Plant ${rng.int(1, 6)}` : 'Contract Works'}`;
    case 'AGRI':
      if (type === 'Agri-Input Dealer') return `${rng.pick(SHOP_PREFIX)} Krishi Seva Kendra`;
      if (type === 'FPO') return `${rng.pick(PLACE_PREFIX)} Farmers Producer Co.`;
      return personName(rng);
    case 'BFSI':
      return personName(rng);
    case 'SECURITY':
      return `${rng.pick(PLACE_PREFIX)} ${type === 'Warehouse' ? 'Warehousing' : type === 'Retail Mall' ? 'Mall' : type === 'Residential Society' ? 'Residency CHS' : type === 'Industrial Site' ? 'Industrial Park' : 'Corporate Tower'}`;
    case 'SURVEY':
      return `${rng.pick(SHOP_PREFIX)} ${type === 'Pharmacy' ? 'Pharmacy' : type === 'Electronics Store' ? 'Electronics' : type === 'Household' ? 'Household Panel' : 'Retail'}`;
    default:
      return `${rng.pick(PLACE_PREFIX)} ${rng.pick(['Enterprises', 'Traders', 'Associates'])}`;
  }
}

export const DEVICE_MODELS: { model: string; os: 'ANDROID' | 'IOS'; osVersion: string }[] = [
  { model: 'Samsung Galaxy M34', os: 'ANDROID', osVersion: 'Android 14' },
  { model: 'Redmi Note 13', os: 'ANDROID', osVersion: 'Android 14' },
  { model: 'Vivo T2', os: 'ANDROID', osVersion: 'Android 13' },
  { model: 'OnePlus Nord CE3', os: 'ANDROID', osVersion: 'Android 14' },
  { model: 'Realme Narzo 60', os: 'ANDROID', osVersion: 'Android 13' },
  { model: 'Motorola G54', os: 'ANDROID', osVersion: 'Android 14' },
  { model: 'iPhone 13', os: 'IOS', osVersion: 'iOS 18.4' },
  { model: 'iPhone 14', os: 'IOS', osVersion: 'iOS 19.1' },
];
