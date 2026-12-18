"""Import verified disclosures for registered instruments; never fetch providers on a page view."""
import json
import hashlib
import time
from contextlib import ExitStack, contextmanager
from datetime import date
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import urlopen

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from scripts import fundamentals_pilot_once as shared
from scripts.fundamentals.focus_review import plan_for


@contextmanager
def open_import(connect, attempts):
    # Retry only a timeout opening the pinned transport. Never repeat an import.
    with ExitStack() as stack:
        for attempt in range(attempts):
            try:
                transport=stack.enter_context(connect())
                break
            except TimeoutError:
                if attempt+1==attempts:
                    raise
                print('ECB connection timed out before import, retrying',flush=True)
                time.sleep(5*(attempt+1))
        yield transport


def main():
    args=sys.argv[1:]
    history_day=None
    if len(args)==3 and args[:2]==['--fx-only','--day']:
        history_day=date.fromisoformat(args[2]).isoformat()
    elif args not in ([],['--fx-only'],['--check']):
        raise ValueError('import_arguments')
    dataset=json.loads((ROOT/'scripts/fundamentals/focus_disclosures.json').read_text(encoding='utf-8'))
    docs=[(d,plan_for(d,d['reviewed_at'])) for d in dataset]
    if sys.argv[1:]==['--check']:
        subprocess.run(['php',str(ROOT/'scripts/fundamentals/focus_apply.php'),'--check'],
                       input=json.dumps([plan for _,(plan,_,_) in docs]),text=True,check=True)
        print('Validated', len(docs), 'source documents')
        return
    env=os.environ
    if env['GITHUB_REPOSITORY']!='masterxfix/MOSA-2' or env['GITHUB_REF']!='refs/heads/main' or env['EXPECTED_COMMIT']!=env['GITHUB_SHA']:
        raise ValueError('reviewed_commit')
    import paramiko
    fx_only='--fx-only' in args
    if fx_only and any(k.startswith('POSITION_') and v for k,v in env.items()):
        raise ValueError('unexpected_position')
    config=shared.access.configuration(env)
    with open_import(lambda:shared.access.ssh_client(config,{},paramiko),3 if fx_only else 1) as transport:
        position_values = {key: value for key, value in (
            ('position_average_purchase', env.get('POSITION_AVERAGE_EUR')),
            ('position_total_invested', env.get('POSITION_TOTAL_EUR')),
        ) if value}
        previous = {key: value for key, value in (
            ('position_average_purchase', env.get('POSITION_PREVIOUS_AVERAGE_EUR')),
            ('position_total_invested', env.get('POSITION_PREVIOUS_TOTAL_EUR')),
        ) if value}
        if env.get('POSITION_ISIN') or position_values or previous:
            if not env.get('POSITION_ISIN') or (
                len(position_values) != (2 if previous else 1)
                or (previous and previous.keys() != position_values.keys())
            ):
                raise ValueError('Specify an ISIN and one opening value, or both previous and new position values')
            with shared.access.tunnel(transport,{}) as port:
                payload=dict(password=env['MOSA_TEST_DB_PASSWORD'],port=port,
                             isin=env['POSITION_ISIN'],values=position_values,previous=previous)
                subprocess.run(['php',str(ROOT/'scripts/position_opening.php')],text=True,
                               input=json.dumps(payload),check=True,timeout=60)
            return
        plans=[]
        for doc,(plan,evidence,stored) in ([] if fx_only else docs):
            profile={'execution':'fundamentals-review-'+stored['sha256'][:32]}
            shared.archive(transport,'archive',env,None,stored,evidence,selected=profile)
            plan['archive']=shared.archive(transport,'verify',env,None,stored,selected=profile)
            plans.append(dict(isin=doc['isin'],**{'class':doc['class']},plan=plan))
        payload=dict(plans=plans)
        file='eurofxref-hist-90d.xml' if history_day else 'eurofxref-daily.xml'
        url='https://www.ecb.europa.eu/stats/eurofxref/'+file
        limit=262144 if history_day else 65536
        try:
            with urlopen(url,timeout=12) as response:
                if response.status!=200 or response.geturl()!=url:
                    raise ValueError('ECB response')
                xml=response.read(limit+1)
            if not 0<len(xml)<=limit:
                raise ValueError('ECB size')
            meta=dict(sha256=hashlib.sha256(xml).hexdigest(),bytes=len(xml),content_type='application/xml',url=url)
            profile=dict(execution='fundamentals-ecb-'+meta['sha256'][:32])
            shared.archive(transport,'archive',env,None,meta,xml,selected=profile)
            archive=shared.archive(transport,'verify',env,None,meta,selected=profile)
            payload['fx']=dict(xml=xml.decode('utf-8'),archive=archive,history_day=history_day)
        except (OSError,ValueError) as err:
            if not plans:
                raise
            print('ECB unavailable:',type(err).__name__)
        with shared.access.tunnel(transport,{}) as port:
            result=subprocess.run(['php',str(ROOT/'scripts/fundamentals/focus_apply.php')],text=True,
                                  input=json.dumps(dict(password=env['MOSA_TEST_DB_PASSWORD'],port=port,**payload)),
                                  capture_output=True,timeout=540)
            if result.returncode:
                raise RuntimeError(result.stderr[:100])
            print('Independent database readback:',json.loads(result.stdout))

if __name__=='__main__':
    main()
