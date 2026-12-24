"""Cross-session receipt test. Localhost only, disposable worker and authenticator."""
import json
from uuid import uuid4
from playwright.sync_api import expect

def exercise(p, owner, base):
    assert base=='http://localhost:8176/'
    def worker(action='claim',**params):
        res=owner.request.post(base+'api/nova-transport/worker.php',
            headers={'X-M2-Nova-Worker':'a'*64},data=dict(action=action,**params))
        assert res.status==200, res.status
        return res.json().get('job')
    assert worker() is None
    chat=base+'api/nova_chat.php'
    csrf=owner.request.get(chat).json()['csrf']
    p.evaluate("""() => {
        localStorage.setItem('m2.nel.enabled','1');
        window.notices=[];
        window.Notification=class {
            static permission='granted';
            constructor(title,opts){window.notices.push(this);this.content=title+' '+opts.body}
            close(){}
        };
        const real=window.fetch;
        window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
            ? Promise.resolve(Response.json({version:1,state:'fido2_contact'})) : real(url,options);
    }""")
    res=owner.request.post(chat, headers={'Origin':base[:-1]}, data=dict(id=uuid4().hex,csrf=csrf,text='/ai'))
    assert res.status==202,res.status
    p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    p.wait_for_function('window.notices.length===1',timeout=15000)
    assert 'AI' not in p.evaluate('notices[0].content')
    other=p.context.new_page()
    other.add_init_script('''window.count=0; window.Notification=class {
      static permission='granted'; constructor(){window.count++} close(){}
    };''')
    other.goto(base+'home.html')
    expect(other.locator('#nova-review-open')).to_be_visible()
    other.evaluate("navigator.locks.request('m2.nova.notice',()=>true)")
    assert other.evaluate('window.count')==0
    other.close()
    p.bring_to_front()
    p.evaluate('notices[0].onclick()')
    expect(p.locator('#nova-review')).to_be_visible()
    assert worker() is None
    ticket=owner.request.get(chat+'?approval=1').json()['approval']['id']
    fake=owner.request.post(base+'api/s01/ai.php',headers={'Origin':base[:-1],'X-M2-AI':'1'},
        data=dict(op='finish',approval=ticket,reader=dict(version=1,state='fido2_contact')))
    assert fake.status==403 and worker() is None
    p.evaluate("""() => {
        const ready=window.fetch;
        window.fetch=(url,options)=>String(url).startsWith('http://127.0.0.1:18766/')
          ? Promise.reject(new Error('offline')) : ready(url,options);
        window.restoreReader=()=>{window.fetch=ready};
    }""")
    p.locator('#nova-review [data-allow]').click()
    expect(p.locator('#nova-review [data-result]')).to_contain_text('Kartenstatus fehlt')
    assert worker() is None
    p.evaluate('restoreReader()')
    with p.expect_response(lambda r:r.url.endswith('/api/s01/ai.php') and r.request.post_data_json['op']=='finish',timeout=10000) as receipt:
        p.locator('#nova-review [data-allow]').click()
    assert receipt.value.json()=={'approved':True}
    job=worker()
    assert job['id']==ticket and job['history']==[] and job['navigation']==[] and worker() is None
    values=json.loads(job['text'][job['text'].index('{'):])
    assert len(values)==3
    worker('complete',id=ticket,lease=job['lease'],ok=True,reply='|'.join(values.values()))
    status=owner.request.get(chat+'?approval=1').json()['approval']
    assert status['phase']=='confirmed' and 'reply' not in status
    expect(p.locator('#nova-review [data-result]')).to_contain_text('korrekt zurückgemeldet',timeout=6500)
    assert p.evaluate('notices.length')==1
    p.locator('#nova-review [data-close]').click()
    print('NOVA cross-session notice, explicit one-use UV and private receipt PASS')
    activities=base+'api/activities.php'
    assert owner.request.get(activities).status==403
    response=owner.request.get(activities,headers={'X-M2-Activities':'1'})
    assert response.status==200 and 'no-store' in response.headers['cache-control']
    assert ticket not in response.text() and job['lease'] not in response.text()
    assert all(v not in response.text() for v in values.values())
    assert response.json()['rows'][0]['result']=='3 von 3 korrekt'
    log=p.context.new_page()
    log.goto(base+'home.html')
    log.locator('[data-reader-status]').click()
    expect(log).to_have_url(base+'aktivitaeten.html')
    expect(log.locator('[data-ac-rows] tr').first).to_contain_text('3 von 3 korrekt')
    log.locator('[data-ac-rows] button').first.click()
    expect(log.locator('[data-ac-rows] tr')).to_have_count(5)
    log.locator('[data-filter=stop]').click()
    expect(log.locator('[data-ac-rows] tr').first).to_contain_text('Unbestätigt')
    log.locator('[data-filter=chat]').click()
    expect(log.locator('[data-ac-empty]')).to_be_visible()
    log.locator('[data-filter=all]').click()
    log.set_viewport_size(dict(width=390,height=844))
    assert log.evaluate("document.querySelector('main').scrollWidth<=innerWidth")
    log.close()
    print('M2 reader, activity history, mobile sizing and filters PASS')
