"""Translate dated issuer disclosures into the existing reviewed-facts import format."""
from datetime import date
from decimal import Decimal
import json
from urllib.parse import urlsplit

from scripts.fundamentals.curated import METHOD, load, need

# Snapshot metrics carry their reporting interval in the definition. A half-year
# result must never become a quarterly, annual or trailing-twelve-month result.
METRICS = {
    'eps_3m': ('Gewinn je Aktie · 3 Monate', 'monetary_per_share', 'Reported basic earnings per ordinary share for three months ending on the date shown.'),
    'eps_6m': ('Gewinn je Aktie · 6 Monate', 'monetary_per_share', 'Reported basic earnings per ordinary share for six months ending on the date shown.'),
    'eps_9m': ('Gewinn je Aktie · 9 Monate', 'monetary_per_share', 'Reported basic earnings per ordinary share for nine months ending on the date shown.'),
    'eps_fy': ('Gewinn je Aktie · Geschäftsjahr', 'monetary_per_share', 'Reported basic earnings per ordinary share for the fiscal year ending on the date shown.'),
    'market_cap_reported': ('Marktkapitalisierung', 'monetary', 'Market capitalization stated by the issuer on the reporting date.'),
    'shares_outstanding': ('Ausstehende Aktien', 'share_count', 'Outstanding ordinary shares explicitly identified by the issuer; excludes weighted-average counts.'),
    'parent_equity': ('Eigenkapital der Aktionäre', 'monetary', 'Equity attributable to the ordinary shareholders of the parent in units of reporting currency.'),
    'dividend_fy': ('Jahresdividende je Aktie', 'monetary_per_share', 'Approved gross cash dividend per share for the fiscal year ending on the date shown.'),
    'dividend_yield_ttm': ('Dividendenrendite · 12 Monate', 'ratio', 'Cash dividend yield for the preceding twelve months in percentage points on the stated date.'),
    'price_to_book': ('KBV', 'ratio', 'Price to book ratio on the stated date.'),
    'beta_1y': ('Beta · 1 Jahr', 'ratio', 'Published one-year beta. Benchmark and sampling basis must be identified in the source locator.'),
    'fund_accumulating': ('Ertragsverwendung', 'ratio', '1 denotes an accumulating class, 0 a distributing class, as confirmed by the fund provider.'),
}
def plan_for(doc, reviewed_at):
    isin, issuer, source_url, records = (doc[k] for k in ('isin','issuer','url','facts'))
    identity = {'isin':isin,'name':issuer}
    host = urlsplit(source_url).hostname
    metrics, units, periods, facts = {}, {}, {}, []
    for key, day, value, currency, locator in records:
        label, dim, meaning = METRICS[key]
        date.fromisoformat(day)
        amount = Decimal(value)
        money = dim in ('monetary','monetary_per_share')
        need((money and currency and len(currency)==3 and currency.isalpha() and currency.isupper())
             or (not money and currency is None), 'UNIT')
        if key in ('shares_outstanding','market_cap_reported','price_to_book'):
            need(amount > 0, 'VALUE')
        if key in ('dividend_yield_ttm','dividend_fy'):
            need(amount >= 0, 'VALUE')
        if key=='fund_accumulating':
            need(value in ('0','1'), 'FUND_POLICY')
        unit = 'FOCUS_'+(currency+('_PS' if dim=='monetary_per_share' else '') if money else dim.upper())
        unit_name = currency+('/Aktie' if dim=='monetary_per_share' else '') if money else ('Stück' if dim=='share_count' else 'Zahl')
        units[unit] = dict(unit_key=unit,unit_version='1',display_name=unit_name,dimension_key=dim,monetary_currency_code=currency,scale_numerator='1',scale_denominator='1',status='frozen')
        metrics[key] = dict(metric_key=key,display_name=label,category='valuation',value_semantics=meaning,dimension_key=dim,value_type='decimal',status='active')
        periods[day] = dict(period_type='snapshot',fiscal_year=None,fiscal_quarter=None,period_start=None,period_end=None,as_of_at=day+' 00:00:00.000000')
        facts.append(dict(metric_key=key,period=day,value=value,unit_key=unit,original_unit=unit_name,original_label=label,section=locator,column=day,locator=locator,
                          rounded=dim!='share_count',decimal_places=len(value.partition('.')[2]),validation_status='manually_reviewed'))
    manifest=dict(format='mosa2-curated-facts-v2',manifest_id='issuer-'+isin.lower(),issuer=identity,input_method=METHOD,
                  source_classification='issuer_primary_document',primary_url=source_url,link_document=True,
                  source=dict(source_key='review_'+isin.lower()+'_'+host.replace('.','_'),source_type=METHOD,display_name=issuer,base_url='https://'+host+'/',enabled='0'),
                  research=dict(researched_at=reviewed_at,time_status='known_utc',review_status='primary_document_manually_verified',independently_refetched_by_runner=False),
                  comparison_sources=[],fiscal_year_start_month=1,metrics=list(metrics.values()),units=list(units.values()),periods=periods,facts=facts)
    raw=json.dumps(manifest,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
    return load(raw,reviewed_at,identity)
