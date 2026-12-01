export const overduePostedSql = (bill: string) =>
 `COALESCE((SELECT SUM(cents) FROM s_overdue_charge_decisions WHERE bill_id=${bill} AND decision='posted' AND EXISTS(SELECT 1 FROM s_bills WHERE id=${bill} AND status<>'void')),0)`;
