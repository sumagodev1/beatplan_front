/**
 * Icon registry for metadata-driven UI: blueprints, entities, field types and request types store
 * icon *names* (strings) so they can live in JSON config; this maps them to lucide components.
 */
import {
  Activity, AlignLeft, Box, Building2, Calendar, CalendarDays, Camera, ChevronDownSquare, CircleDot, ClipboardCheck,
  ClipboardList, Clock, Code, Contact, Crop, Currency, Elevator, Factory, FileText, Gift, Hash, Hospital, IndianRupee,
  Landmark, LayoutGrid, LifeBuoy, Link, ListChecks, ListTodo, Mail, MapPin, MapPinPlus, MessageSquare, Network, Package,
  PenLine, Phone, Pill, QrCode, Receipt, Route, ScanSearch, Shield, ShieldCheck, ShoppingCart, Signature, Siren, Sprout,
  Square, SquareCheck, Star, Stethoscope, Store, Text, Truck, Type, UserPlus, UserSearch, Users, Verified, Wallet,
  Warehouse, Wheat, Wrench, type LucideIcon,
} from 'lucide-react';

export const ICONS: Record<string, LucideIcon> = {
  Activity, AlignLeft, Box, Building2, Calendar, CalendarDays, Camera, ChevronDownSquare, CircleDot, ClipboardCheck,
  ClipboardList, Clock, Code, Contact, Crop, Currency, Elevator, Factory, FileText, Gift, Hash, Hospital, IndianRupee,
  Landmark, LayoutGrid, LifeBuoy, Link, ListChecks, ListTodo, Mail, MapPin, MapPinPlus, MessageSquare, Network, Package,
  PenLine, Phone, Pill, QrCode, Receipt, Route, ScanSearch, Shield, ShieldCheck, ShoppingCart, Signature, Siren, Sprout,
  Square, SquareCheck, Star, Stethoscope, Store, Text, Truck, Type, UserPlus, UserSearch, Users, Verified, Wallet,
  Warehouse, Wheat, Wrench,
};

/** Names offered in icon pickers (entity builder, blueprint studio). */
export const ICON_CHOICES = [
  'Box', 'Store', 'ShoppingCart', 'Package', 'Truck', 'Warehouse', 'Factory', 'Wrench', 'Stethoscope', 'Pill', 'Gift',
  'Hospital', 'Building2', 'Landmark', 'Wallet', 'Receipt', 'ClipboardList', 'ClipboardCheck', 'ListChecks', 'ScanSearch',
  'ShieldCheck', 'Shield', 'Siren', 'Sprout', 'Wheat', 'UserSearch', 'Users', 'Contact', 'QrCode', 'LifeBuoy', 'MessageSquare',
  'FileText', 'Star', 'MapPin', 'Route', 'Network', 'LayoutGrid', 'Activity',
];

export function iconOf(name?: string | null): LucideIcon {
  return (name && ICONS[name]) || Box;
}

export function DynIcon({ name, className, size }: { name?: string | null; className?: string; size?: number }) {
  const I = iconOf(name);
  return <I className={className} size={size} aria-hidden />;
}
