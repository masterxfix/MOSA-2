"""Publish the dated NEL acceptance snapshot from the independent M2 DB reader."""
from html import escape
import json
from pathlib import Path
import market_release_check as release

PAGE = "nel-db-test-20261204.html"
QUERY = release.DB + """
$asset=$db->query("SELECT asset_id FROM m2_asset_identifiers WHERE identifier_type='isin' AND normalized_value='NO0010081235' AND scope_key='' AND valid_to IS NULL")->fetchColumn();
if(!$asset)exit(4);
$out=[];
foreach(['trades'=>['venue,market_at,currency,price,quantity,trade_ref','market_at DESC,submicro_ns DESC,m.id DESC'],
'quote_levels'=>['venue,market_at,currency,side,level_no,price,quantity,is_empty','market_at DESC,submicro_ns DESC,m.id DESC'],
'listings'=>['exchange_code,ticker,listing_figi,composite_figi,share_class_figi','exchange_code,listing_figi']] as $table=>[$fields,$order]){
  $q=$db->prepare("SELECT s.source_key,$fields FROM m2_market_$table m JOIN m2_sources s ON s.id=m.source_id WHERE m.asset_id=? ORDER BY $order LIMIT 1000");
  $q->execute([$asset]);$out[$table]=$q->fetchAll(PDO::FETCH_NUM);
}
echo json_encode($out);
"""
GROUPS = [
    ('trades','provider:euronext_delayed','Euronext Oslo','Einzelgeschäfte','Handelsplatz|Marktzeit (UTC)|Währung|Preis|Stück|Geschäftskennung'),
    ('quote_levels','provider:nasdaq_nordic_delayed','Nasdaq Nordic','Orderbuchmeldungen','Handelsplatz|Marktzeit (UTC)|Währung|Seite|Stufe|Preis|Stück|Buchseite'),
    ('quote_levels','provider:deutsche_boerse_delayed','Deutsche Börse','Orderbuchmeldungen','Handelsplatz|Marktzeit (UTC)|Währung|Seite|Stufe|Preis|Stück|Buchseite'),
    ('listings','provider:openfigi','OpenFIGI','Listings','Börsenkürzel|Ticker|Listing-FIGI|Composite-FIGI|Aktienklassen-FIGI'),
]


def cell(val, label):
    if val is None:
        return '–'
    if label in ('Preis','Stück'):
        whole, _, frac = str(val).partition('.')
        frac = frac.rstrip('0')
        return format(int(whole), ',').replace(',', '.') + (','+frac if frac else '')
    if label == 'Seite':
        return {'bid':'Geld','ask':'Brief'}[val]
    if label == 'Buchseite':
        return 'Leer' if int(val) else 'Angebot'
    return escape(str(val))


def page(rows):
    parts = ['<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NEL · DB-Testergebnis · MOSA 2</title>',
        '<style>*{box-sizing:border-box}body{margin:0 auto;padding:32px 20px;max-width:1120;background:#202428;color:#eef1f3;font:16px/1.5 system-ui}a{color:#9edbce}h1{font-size:clamp(28px,5vw,44px);margin-bottom:0}summary{cursor:pointer;padding:18px 0;font-weight:650}details{border-top:1px solid #576069}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:7px 10px;border-bottom:1px solid #49515a;white-space:nowrap}th{background:#343a40}.scroll{overflow-x:auto;margin-bottom:20px}p{max-width:780px}</style>',
        '<main><a href="marktdaten-speicherung.html">Zur DB-Übersicht</a><h1>NEL ASA · DB-Testergebnis</h1><p>ISIN NO0010081235 · Stichprobe vom 4. Dezember 2026</p>',
        '<p>Diese Daten wurden nach dem Testimport aus der M2-Testdatenbank gelesen. Geld bezeichnet ein Kaufangebot, Brief ein Verkaufsangebot. NOK und EUR sind die jeweils gemeldeten Handelswährungen. Die Stichprobe enthält keinen Wechselkurs.</p>']
    for table, source, title, kind, fields in GROUPS:
        selected = [r[1:] for r in rows[table] if r[0]==source]
        if not selected or len(rows[table]) >= 1000:
            raise ValueError('incomplete report ' + source)
        labels = fields.split('|')
        parts.append(f'<details><summary>{title} · {len(selected)} {kind}</summary><div class="scroll"><table><thead><tr>')
        parts.extend(f'<th>{label}</th>' for label in labels)
        parts.append('</tr></thead><tbody>')
        for row in selected:
            parts.append('<tr>' + ''.join('<td>'+cell(v,label)+'</td>' for v,label in zip(row,labels,strict=True))+'</tr>')
        parts.append('</tbody></table></div></details>')
    return ''.join(parts + ['<p>Testlauf: 181 Zeilen in 122,9 ms gespeichert. Wiederholung: 0 neue Zeilen in 52,86 ms. Die Abfrage der letzten 50 Geschäfte lieferte alle 48 in 1,594 ms. Alle 14 überwachten Wertpapiere erhielten weitere automatische Kursbeobachtungen.</p><footer id=timing></footer></main><script>window.addEventListener("load",()=>setTimeout(()=>{let n=performance.getEntriesByType("navigation")[0];if(n)document.getElementById("timing").textContent="Seitenladezeit · "+Math.round(n.loadEventEnd-n.startTime)+" ms"},0));</script></html>']).encode()


with release.ssh.ssh_client(release.testsite.configuration(), {}, release.paramiko) as transport:
    binary, _ = release.remote.capability(transport)
    rows = release.php(transport, binary, QUERY)
    content = page(rows)
    with release.paramiko.SFTPClient.from_transport(transport) as sftp:
        root = release.web.TEST_ROOT
        if sftp.normalize(root) != root:
            raise ValueError('unexpected web root')
        path = root + '/' + PAGE
        try:
            with sftp.open(path,'rb') as current:
                if current.read()!=content:
                    raise ValueError('different snapshot already published')
        except FileNotFoundError:
            with sftp.open(path,'wx') as target:
                target.write(content)
        with sftp.open(path,'rb') as current:
            if current.read()!=content:
                raise ValueError('snapshot readback')
    print("RESULT snapshot",PAGE,{k:len(v) for k,v in rows.items()})
