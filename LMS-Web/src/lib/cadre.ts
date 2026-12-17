// Cadre (HR_EMP_MASTER.GRADE_CD): senior, middle, junior, non-management and
// workers, each in four levels — SM-4 … WR-1.
export const CADRE_CODES: string[] = ["SM", "MM", "JM", "NM", "WR"].flatMap((g) => [4, 3, 2, 1].map((n) => `${g}-${n}`));
