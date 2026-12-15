// sortdesk icons for the sort-center floor. Same grid and stroke as lucide (24 px, round joins),
// so they sit next to the shadcn/ui icons. Color comes from the text color.
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };

function Base({ size = 24, strokeWidth = 1.75, children, ...rest }: IconProps & { children: React.ReactNode }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

/** พัสดุ */
export const ParcelIcon = (p: IconProps) => <Base {...p}><path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9z" /><path d="M3.5 7.5 12 12l8.5-4.5" /><path d="M12 12v9" /><path d="m7.75 5.25 8.5 4.5" /></Base>;
/** รับเข้า / ลงของ */
export const InboundIcon = (p: IconProps) => <Base {...p}><path d="M2.5 10 12 3.5l9.5 6.5" /><path d="M5 8.5V20" /><path d="M19 8.5V20" /><path d="M2.5 20h19" /><path d="M12 9v7" /><path d="m9 13 3 3 3-3" /></Base>;
/** ป้อนเข้าเครื่อง (induct) */
export const InductIcon = (p: IconProps) => <Base {...p}><rect x="2.5" y="16" width="19" height="4.5" rx="2.25" /><rect x="8.5" y="8" width="7" height="5.5" rx="1" /><path d="m10 3.5 2 2 2-2" /></Base>;
/** เครื่องคัดแยก */
export const SorterIcon = (p: IconProps) => <Base {...p}><rect x="2.5" y="5.5" width="19" height="13" rx="6.5" /><rect x="7" y="10" width="10" height="4" rx="2" /></Base>;
/** เครื่องคัดแยกหยุด */
export const SorterStopIcon = (p: IconProps) => <Base {...p}><rect x="2.5" y="5.5" width="19" height="13" rx="6.5" /><path d="M10.25 9.5v5" /><path d="M13.75 9.5v5" /></Base>;
/** ช่องปลายทาง (chute) */
export const ChuteIcon = (p: IconProps) => <Base {...p}><path d="M3 4h3.2l6.3 7" /><path d="M3 8h1.8l4.2 4.7" /><rect x="9" y="13.5" width="12" height="7" rx="1.5" /><path d="M13.5 17h3" /></Base>;
/** งานค้าง */
export const BacklogIcon = (p: IconProps) => <Base {...p}><rect x="3" y="13" width="8" height="7" rx="1" /><rect x="13" y="13" width="8" height="7" rx="1" /><rect x="8" y="4.5" width="8" height="7" rx="1" /></Base>;
/** รถออก */
export const TruckOutIcon = (p: IconProps) => <Base {...p}><rect x="2" y="6" width="12" height="10" rx="1" /><path d="M14 9h3.6a1 1 0 0 1 .8.4l2.4 3.2a1 1 0 0 1 .2.6V16h-7" /><circle cx="6.5" cy="17.5" r="2" /><circle cx="17" cy="17.5" r="2" /></Base>;
/** รถเสี่ยงตกรอบ */
export const TruckLateIcon = (p: IconProps) => <Base {...p}><rect x="2" y="9.5" width="9.5" height="7" rx="1" /><path d="M11.5 11.5h2.6l2.4 2.6V16.5h-5" /><circle cx="5.5" cy="18" r="1.75" /><circle cx="13.5" cy="18" r="1.75" /><circle cx="18" cy="6.5" r="4" /><path d="M18 4.5v2l1.3 1.2" /></Base>;
/** ย้ายคน */
export const StaffMoveIcon = (p: IconProps) => <Base {...p}><circle cx="8" cy="7" r="3" /><path d="M3 20v-.5a5 5 0 0 1 10 0v.5" /><path d="M15.5 12h6" /><path d="m19 9.5 2.5 2.5-2.5 2.5" /></Base>;
/** ถามเอเจนต์ */
export const AskIcon = (p: IconProps) => <Base {...p}><path d="M4.5 4.5h15a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 3.5V17h-2A1.5 1.5 0 0 1 3 15.5V6a1.5 1.5 0 0 1 1.5-1.5z" /><path d="m12 7.5 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z" /></Base>;
/** สรุปปลายกะ */
export const ShiftEndIcon = (p: IconProps) => <Base {...p}><rect x="5" y="4.5" width="14" height="17" rx="2" /><path d="M9 4.5V3h6v1.5" /><path d="M9 10h6" /><path d="M9 14h4" /><path d="m13.5 18 1.5 1.5 3-3" /></Base>;
