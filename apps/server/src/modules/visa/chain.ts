// The chain an Umrah visa depends on, which the agency must be able to prove:
// a licensed Saudi Umrah company, and the season contract with it recorded on Nusuk, valid on the travel dates.
import type { Db, Row } from '../../core/db';

export type ChainGap =
  | 'saudi_company_missing'
  | 'saudi_company_wrong_kind'
  | 'saudi_company_inactive'
  | 'nusuk_contract_missing'
  | 'nusuk_contract_wrong_kind'
  | 'nusuk_contract_other_company'
  | 'nusuk_contract_not_active'
  | 'nusuk_contract_not_covering_dates';

const GAP_TEXT: Record<ChainGap, string> = {
  saudi_company_missing: 'no Saudi Umrah company is set',
  saudi_company_wrong_kind: 'the supplier set as Saudi company is not a Saudi Umrah company',
  saudi_company_inactive: 'the Saudi Umrah company is inactive',
  nusuk_contract_missing: 'no Nusuk contract is set',
  nusuk_contract_wrong_kind: 'the contract set is not a Nusuk agent contract',
  nusuk_contract_other_company: 'the Nusuk contract is with another company',
  nusuk_contract_not_active: 'the Nusuk contract is not active',
  nusuk_contract_not_covering_dates: 'the Nusuk contract does not cover the travel dates',
};

export interface Chain {
  ok: boolean;
  /** The links that are missing or broken, in the order of the chain. */
  missing: ChainGap[];
  saudi_company: { id: string; name: string; licence_no: string | null; is_active: boolean } | null;
  nusuk_contract: { id: string; reference: string | null; season_label: string | null; starts_on: string | null; ends_on: string | null; status: string } | null;
}

export function describeGaps(gaps: ChainGap[]): string {
  return gaps.map((g) => GAP_TEXT[g]).join('; ');
}

/** The chain as it stands for these two records and these travel dates. Reads nothing: the caller brings the rows. */
export function evaluateChain(company: Row | null, contract: Row | null, travelStart: string, travelEnd: string): Chain {
  const missing: ChainGap[] = [];
  if (!company) missing.push('saudi_company_missing');
  else {
    if (company.kind !== 'saudi_umrah_company') missing.push('saudi_company_wrong_kind');
    if (!company.is_active) missing.push('saudi_company_inactive');
  }
  if (!contract) missing.push('nusuk_contract_missing');
  else {
    if (contract.kind !== 'nusuk_agent') missing.push('nusuk_contract_wrong_kind');
    if (company && contract.supplier_id !== company.id) missing.push('nusuk_contract_other_company');
    if (contract.status !== 'active') missing.push('nusuk_contract_not_active');
    // An open-ended side of the contract covers every date on that side.
    if ((contract.starts_on && contract.starts_on > travelStart) || (contract.ends_on && contract.ends_on < travelEnd)) missing.push('nusuk_contract_not_covering_dates');
  }
  return {
    ok: missing.length === 0,
    missing,
    saudi_company: company ? { id: company.id, name: company.name, licence_no: company.licence_no, is_active: company.is_active } : null,
    nusuk_contract: contract
      ? { id: contract.id, reference: contract.reference, season_label: contract.season_label, starts_on: contract.starts_on, ends_on: contract.ends_on, status: contract.status }
      : null,
  };
}

/** The chain of a departure: the company and the contract named on the departure itself. */
export async function departureChain(db: Db, departure: Row): Promise<Chain> {
  const company = await db.find('supplier', departure.saudi_company_id);
  const contract = await db.find('supplier_contract', departure.nusuk_contract_id);
  return evaluateChain(company, contract, departure.departs_on, departure.returns_on);
}

/**
 * The chain of an Umrah visa sold alone (no departure): the company is the case's supplier, and the contract is
 * that company's Nusuk contract which best fits the travel dates.
 */
export async function supplierChain(db: Db, supplierId: string | null, travelStart: string, travelEnd: string): Promise<Chain> {
  const company = await db.find('supplier', supplierId);
  const contract = company
    ? await db.maybeOne(
        `SELECT * FROM supplier_contract
         WHERE supplier_id = $1 AND kind = 'nusuk_agent'
         ORDER BY (status = 'active') DESC,
                  (coalesce(starts_on, '-infinity') <= $2::date AND coalesce(ends_on, 'infinity') >= $3::date) DESC,
                  ends_on DESC NULLS FIRST
         LIMIT 1`,
        [company.id, travelStart, travelEnd],
      )
    : null;
  return evaluateChain(company, contract, travelStart, travelEnd);
}
