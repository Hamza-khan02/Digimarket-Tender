/** Pure conversions between the engine record and the review form (unit-tested). */
const ENGINE_DATE = /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/;

export const toInputDate = (v) => (typeof v === 'string' && ENGINE_DATE.test(v) ? `${v.slice(0, 10).replace(/\//g, '-')}T${v.slice(11, 16)}` : '');
export const toEngineDate = (v) => (v ? `${v.slice(0, 10).replace(/-/g, '/')} ${v.slice(11, 16)}:00` : null);

export function formValues(r) {
  return {
    local_title: r.local_title ?? '', notice_title: r.notice_title ?? '', local_description: r.local_description ?? '',
    notice_summary_english: r.notice_summary_english ?? '', notice_no: r.notice_no ?? '', org_name: r.customer_details?.[0]?.org_name ?? '',
    publish_date: toInputDate(r.publish_date), notice_deadline: toInputDate(r.notice_deadline), est_amount: r.est_amount || '',
    currency: r.currency ?? '', earnest_money_deposit: r.earnest_money_deposit ?? '', contract_duration: r.contract_duration ?? '',
    eligibility: r.eligibility ?? '', cpvs: (r.cpvs ?? []).map((c) => c.cpv_code).join(', '), notice_contract_type: r.notice_contract_type ?? '', comment: '',
  };
}

/** Only the fields the reviewer actually changed, converted back into engine record fields. */
export function toFields(values, initial, record) {
  const fields = {};
  const changed = (k) => String(values[k] ?? '') !== String(initial[k] ?? '');
  for (const k of ['local_title', 'notice_title', 'notice_no', 'currency', 'earnest_money_deposit', 'contract_duration', 'notice_contract_type']) {
    if (changed(k)) fields[k] = values[k] === '' ? null : values[k];
  }
  for (const k of ['local_description', 'notice_summary_english', 'eligibility']) if (changed(k)) fields[k] = values[k] ? values[k] : null;
  if (changed('publish_date')) fields.publish_date = toEngineDate(values.publish_date);
  if (changed('notice_deadline')) { fields.notice_deadline = toEngineDate(values.notice_deadline); fields.is_deadline_assumed = false; }
  if (changed('est_amount')) { const n = values.est_amount === '' ? 0 : Number(values.est_amount); fields.est_amount = n; fields.netbudgetlc = n; }
  if (changed('cpvs')) fields.cpvs = [...new Set(values.cpvs.split(/[\s,;]+/).filter(Boolean))].map((cpv_code) => ({ cpv_code }));
  if (changed('org_name')) fields.customer_details = [{ ...(record.customer_details?.[0] ?? {}), org_name: values.org_name }, ...(record.customer_details?.slice(1) ?? [])];
  return fields;
}
