// F-07/F-08: an invoice-level discount is shared between the lines in proportion to their totals. In a tax-inclusive sale
// the discount carries tax, so only its net part lowers the profit — for the invoice and for each line alike (the line
// profits also feed the category profits sent with the sale). Pure module.

/** 1 / (1 + rate) for a tax-inclusive sale with a positive rate, else 1. */
export function discountTaxFactor(taxMode: string | undefined, taxRate: number): number {
  return taxMode === 'gross' && taxRate > 0 ? 1 / (1 + taxRate / 100) : 1;
}

/** The line's profit after its share of the invoice discount (8 decimals). */
export function lineProfitAfterDiscount(line: { profit: number; total: number }, discountRatio: number, taxFactor: number): number {
  return Math.round((line.profit - line.total * discountRatio * taxFactor) * 1e8) / 1e8;
}

/** Tax mode of a stored invoice row (`invoices.tax_inclusive`), for the reports' profit fallback (F-09). */
export function storedTaxMode(taxInclusive: boolean | null | undefined): 'inclusive' | 'exclusive' | undefined {
  if (taxInclusive === true) return 'inclusive';
  if (taxInclusive === false) return 'exclusive';
  return undefined;
}
