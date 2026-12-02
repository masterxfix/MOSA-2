"""Measure the collector conflict lookup and the market page's route history in isolated MySQL 8."""
import json
from statistics import median
from time import perf_counter

from test_collector_persistence_mysql import ENABLED, connect
from test_migration5_mysql import Migration5MySQLTests


def main():
    if not ENABLED:
        raise RuntimeError("isolated GitHub MySQL required")
    fixture = Migration5MySQLTests()
    fixture.reset()
    fixture.migrate()
    with connect() as db, db.cursor() as q:
        q.execute("USE h29077_mosa2_test")
        q.execute("SELECT asset_id,source_id,route_id FROM m2_market_current ORDER BY asset_id")
        routes = q.fetchall()
        q.execute("CREATE TEMPORARY TABLE growth_seq (n INT PRIMARY KEY)")
        q.executemany("INSERT INTO growth_seq VALUES (%s)", [(i,) for i in range(1000)])
        stamp = "TIMESTAMPADD(SECOND, -(n+%s), '2025-12-01 00:00:00')"
        sql = """INSERT INTO m2_market_observations
            (asset_id,source_id,route_id,currency,price,market_at,observed_at,dedupe_key,created_at)
            SELECT %s,%s,%s,'EUR',12.3,""" + stamp + "," + stamp + """,
            UNHEX(SHA2(CONCAT_WS('/',%s,%s,n),256)),UTC_TIMESTAMP(6) FROM growth_seq"""
        batches = 200
        write_started = perf_counter()
        for batch in range(batches):
            for route in routes:
                identity = tuple(route[k] for k in ('asset_id','source_id','route_id'))
                q.execute(sql, (*identity, batch*1000,batch*1000,route['route_id'],batch))
            db.commit()
        write_seconds = perf_counter() - write_started
        q.execute("ANALYZE TABLE m2_market_observations")
        q.fetchall()
        q.execute("SELECT COUNT(*) AS n FROM m2_market_observations")
        count = q.fetchone()['n']
        assert count == len(routes)*(batches*1000+1), count
        q.execute("SELECT data_length AS data_bytes,index_length AS index_bytes FROM information_schema.tables "
                  "WHERE table_schema=DATABASE() AND table_name='m2_market_observations'")
        size = q.fetchone()
        print('M2_GROWTH_STORAGE', json.dumps(dict(rows=count, assets=len(routes),
            data_bytes=int(size['data_bytes']), index_bytes=int(size['index_bytes']),
            batch_rows_per_second=round((count-len(routes))/write_seconds))), flush=True)
        cases = {
            'route_history': ("SELECT * FROM m2_market_observations WHERE asset_id=%s AND source_id=%s AND route_id=%s ORDER BY market_at DESC,id DESC LIMIT 101", True, 101),
            'collector_conflict': ("SELECT *,HEX(dedupe_key) FROM m2_market_observations WHERE asset_id=%s AND source_id=%s AND market_at=%s ORDER BY id", False, 1),
        }
        for name, (query, by_route, expected) in cases.items():
            timings = []
            for _ in range(5):
                for route in routes:
                    args = (route['asset_id'],route['source_id'],route['route_id'] if by_route else '2025-12-01 00:00:00')
                    start = perf_counter()
                    q.execute(query, args)
                    assert len(q.fetchall()) == expected
                    timings.append((perf_counter()-start)*1000)
            q.execute('EXPLAIN '+query, args)
            plan = q.fetchone()
            print('M2_GROWTH',json.dumps(dict(query=name,rows=count,assets=len(routes),samples=len(timings),
                median_ms=round(median(timings),2),max_ms=round(max(timings),2),index=plan['key'],extra=plan['Extra'])),flush=True)
            assert plan['key'] and plan['type']!='ALL' and max(timings)<2000


if __name__ == '__main__':
    main()
