"""Translate a bounded sample of original archive rows without deriving prices."""
import hashlib
import re
from decimal import Decimal

ISIN = 'NO0010081235'


def stamp(value):
    match = re.fullmatch(r'(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z', value)
    if not match:
        raise ValueError('unsupported market timestamp')
    date, clock, fraction = match.groups()
    digits = (fraction or '').ljust(9, '0')
    return date + ' ' + clock + '.' + digits[:6], int(digits[6:])


def event(*parts):
    return hashlib.sha256('\n'.join(map(str, parts)).encode()).hexdigest()


def batches(samples):
    output = dict(trades=[], quote_levels=[], listings=[])
    for provider, (file, rows) in samples.items():
        base = {key: file[key] for key in ('asset_id', 'source_id', 'fetch_id')}
        for index, row in enumerate(rows):
            if provider == 'euronext_delayed':
                assert row['MifidInstrumentID'] == ISIN and row['MmtModificationIndicator'] == '-'
                assert row['MifidPriceNotation'] == 'MONE' and not row['MissingPrice']
                market, ns = stamp(row['TradingDateTime'])
                ref = row['TradeUniqueIdentifier']
                assert ref
                output['trades'].append(dict(base, event_key=event(provider,row['Venue'],market[:10],ref),
                    venue=row['Venue'], trade_ref=ref, event_kind='execution', market_at=market,
                    submicro_ns=ns, published_at=stamp(row['PublicationDateTime'])[0], currency=row['MifidCurrency'],
                    price=row['MifidPrice'], quantity=row['MifidQuantity']))
            elif provider == 'openfigi':
                assert row['request'] == {'idType':'ID_ISIN','idValue':ISIN}
                for entry in row['mapping']['data']:
                    output['listings'].append(dict(base,listing_figi=entry['figi'],composite_figi=entry.get('compositeFIGI'),
                        share_class_figi=entry.get('shareClassFIGI'),exchange_code=entry.get('exchCode'),ticker=entry.get('ticker')))
            else:
                levels = []
                if provider == 'nasdaq_nordic_delayed':
                    assert row['Instrument identification code'] == ISIN
                    venue, currency = row['Venue'], row['Price currency']
                    identity = event(provider,file['sha'],index)
                    levels.append(({'BUY':'bid','SELL':'ask'}[row['Side']],1,row['Update date and time'],row['Price'],row['Quantity']))
                else:
                    assert row['instrumentIdentificationCode'] == ISIN and row['priceNotation'] == 'MONE'
                    venue, currency = row['venue'], row['priceCurrency']
                    identity = event(provider,venue,row['messageId'])
                    for side, entries in row['side'].items():
                        for number, item in enumerate(entries,1):
                            levels.append(({'BUYI':'bid','SELL':'ask'}[side],number,item['updateDateAndTime'],item['price'],item['quantity']))
                for side, number, timestamp, price, quantity in levels:
                    market, ns = stamp(timestamp)
                    empty = Decimal(str(price)) == 0 and Decimal(str(quantity)) == 0
                    output['quote_levels'].append(dict(base,event_key=identity, venue=venue,market_at=market,submicro_ns=ns,
                        side=side,level_no=number,currency=currency,price=None if empty else price,
                        quantity=None if empty else quantity,is_empty=int(empty)))
    return output
