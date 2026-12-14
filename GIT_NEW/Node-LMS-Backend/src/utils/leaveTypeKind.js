/**
 * Which leave types are not leave at all but time worked elsewhere.
 *
 * On-Duty / Official Duty / Outdoor Duty (LEAVE_TYPES 8, "OD" / "OUT DOOR
 * DUTY" in both schemas) and Work-From-Home carry no balance: they are never
 * checked against or deducted from ALL_LEAVE_BAL_V. The apply screen shows
 * them as unmetered (balance 999).
 */
const OUTDOOR_PATTERNS = [
  /^OD$/,
  /\bOD\b/,
  /-\s*OD\b/,
  /\bON\s*DUTY\b/,
  /\bOFFICIAL\s*DUTY\b/,
  /\bOUT\s*DOOR\b/,
  /\bOUTDOOR\b/,
];

const WFH_PATTERNS = [/^WFH$/, /\bWFH\b/, /\bWORK\s*(FROM|FRM)\s*HOME\b/];

const norm = (text) => String(text ?? '').trim().toUpperCase();

/** True when a leave code or description denotes On/Official/Outdoor Duty. */
export const isOutdoorDutyType = (text) => {
  const d = norm(text);
  return !!d && OUTDOOR_PATTERNS.some((re) => re.test(d));
};

/** True when a leave code or description denotes Work From Home. */
export const isWorkFromHomeType = (text) => {
  const d = norm(text);
  return !!d && WFH_PATTERNS.some((re) => re.test(d));
};

/** Unmetered types: outdoor duty or work-from-home. */
export const isOdType = (text) => isOutdoorDutyType(text) || isWorkFromHomeType(text);
