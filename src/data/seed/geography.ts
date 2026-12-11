import type { LatLng } from '@/types';

export interface Locality {
  name: string;
  dN: number; // km north of city centre
  dE: number; // km east of city centre
}

export interface CityDef {
  city: string;
  state: string;
  center: LatLng;
  pin: string;
  localities: Locality[];
}

export interface RegionDef {
  name: string;
  cities: CityDef[];
}

const MUMBAI: CityDef = {
  city: 'Mumbai',
  state: 'Maharashtra',
  center: { lat: 19.076, lng: 72.8777 },
  pin: '4000',
  localities: [
    { name: 'Andheri', dN: 4.8, dE: -3.3 },
    { name: 'Bandra', dN: -2.4, dE: -3.9 },
    { name: 'Dadar', dN: -6.4, dE: -3.6 },
    { name: 'Thane', dN: 15.8, dE: 10.5 },
  ],
};
const PUNE: CityDef = {
  city: 'Pune',
  state: 'Maharashtra',
  center: { lat: 18.5204, lng: 73.8567 },
  pin: '4110',
  localities: [
    { name: 'Kothrud', dN: -1.4, dE: -5.2 },
    { name: 'Hadapsar', dN: -1.3, dE: 7.3 },
    { name: 'Baner', dN: 4.3, dE: -7.4 },
    { name: 'Pimpri', dN: 12.2, dE: -6.0 },
  ],
};
const NASHIK: CityDef = {
  city: 'Nashik',
  state: 'Maharashtra',
  center: { lat: 19.9975, lng: 73.7898 },
  pin: '4220',
  localities: [
    { name: 'Nashik Road', dN: -5.3, dE: 5.7 },
    { name: 'College Road', dN: 1.1, dE: -3.2 },
  ],
};
const BENGALURU: CityDef = {
  city: 'Bengaluru',
  state: 'Karnataka',
  center: { lat: 12.9716, lng: 77.5946 },
  pin: '5600',
  localities: [
    { name: 'Indiranagar', dN: 0.8, dE: 5.0 },
    { name: 'Jayanagar', dN: -5.2, dE: -0.1 },
    { name: 'Whitefield', dN: -0.2, dE: 16.8 },
    { name: 'Koramangala', dN: -4.0, dE: 3.2 },
  ],
};
const HYDERABAD: CityDef = {
  city: 'Hyderabad',
  state: 'Telangana',
  center: { lat: 17.385, lng: 78.4867 },
  pin: '5000',
  localities: [
    { name: 'Madhapur', dN: 7.0, dE: -10.1 },
    { name: 'Secunderabad', dN: 6.1, dE: 1.2 },
    { name: 'Kukatpally', dN: 12.2, dE: -9.3 },
  ],
};
const DELHI: CityDef = {
  city: 'New Delhi',
  state: 'Delhi',
  center: { lat: 28.6139, lng: 77.209 },
  pin: '1100',
  localities: [
    { name: 'South Delhi', dN: -8.0, dE: 1.0 },
    { name: 'Dwarka', dN: -4.0, dE: -16.0 },
    { name: 'Rohini', dN: 12.0, dE: -8.0 },
  ],
};
const JAIPUR: CityDef = {
  city: 'Jaipur',
  state: 'Rajasthan',
  center: { lat: 26.9124, lng: 75.7873 },
  pin: '3020',
  localities: [
    { name: 'Malviya Nagar', dN: -4.0, dE: 3.0 },
    { name: 'Vaishali Nagar', dN: 1.5, dE: -7.0 },
  ],
};
const PUNE_INDUSTRIAL: CityDef = {
  city: 'Pune',
  state: 'Maharashtra',
  center: { lat: 18.5204, lng: 73.8567 },
  pin: '4110',
  localities: [
    { name: 'Chakan MIDC', dN: 26.7, dE: 0.7 },
    { name: 'Bhosari', dN: 11.0, dE: -0.7 },
    { name: 'Hinjewadi', dN: 7.9, dE: -12.4 },
    { name: 'Hadapsar', dN: -1.3, dE: 7.3 },
  ],
};
const MUMBAI_INDUSTRIAL: CityDef = {
  ...MUMBAI,
  localities: [
    { name: 'Andheri MIDC', dN: 5.2, dE: -1.5 },
    { name: 'Thane', dN: 15.8, dE: 10.5 },
    { name: 'Navi Mumbai', dN: -4.8, dE: 16.3 },
  ],
};
const BENGALURU_INDUSTRIAL: CityDef = {
  ...BENGALURU,
  localities: [
    { name: 'Whitefield', dN: -0.2, dE: 16.8 },
    { name: 'Electronic City', dN: -14.0, dE: 7.1 },
    { name: 'Peenya', dN: 9.5, dE: -6.0 },
  ],
};

export const GEO_PRESETS: Record<'WEST_SOUTH' | 'NORTH_WEST' | 'INDUSTRIAL', RegionDef[]> = {
  WEST_SOUTH: [
    { name: 'West', cities: [MUMBAI, PUNE, NASHIK] },
    { name: 'South', cities: [BENGALURU, HYDERABAD] },
  ],
  NORTH_WEST: [
    { name: 'North', cities: [DELHI, JAIPUR] },
    { name: 'West', cities: [{ ...MUMBAI, localities: MUMBAI.localities.slice(0, 3) }, { ...PUNE, localities: [PUNE.localities[0], { name: 'Aundh', dN: 4.2, dE: -5.2 }, PUNE.localities[1]] }] },
  ],
  INDUSTRIAL: [
    { name: 'West', cities: [PUNE_INDUSTRIAL, MUMBAI_INDUSTRIAL] },
    { name: 'South', cities: [BENGALURU_INDUSTRIAL] },
  ],
};

export function presetFor(blueprintCode: string | null): RegionDef[] {
  switch (blueprintCode) {
    case 'PHARMA':
    case 'BFSI':
      return GEO_PRESETS.NORTH_WEST;
    case 'ENG_SERVICE':
    case 'MFG_QUALITY':
    case 'SECURITY':
      return GEO_PRESETS.INDUSTRIAL;
    default:
      return GEO_PRESETS.WEST_SOUTH;
  }
}
