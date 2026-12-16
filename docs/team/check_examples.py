"""Check public mock responses against the synthetic fixtures, never production."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def fixture(key):
    return json.loads((ROOT / 'fixtures' / (key + '.json')).read_text(encoding='utf8'))


def check(data):
    require(data['mode'] == 'mock', 'examples must be marked mock')
    patients = data['patient']
    require(len(patients) == 4 and data['staff_session'] == {'role': 'doctor'}, 'sessions')
    for row, (name, status, bound, plan_status) in zip(patients, [
        ('anonymous', 401, None, None), ('unbound', 200, False, 403),
        ('bound_empty', 200, True, 200), ('published', 200, True, 200)
    ]):
        session = None if bound is None else {'role': 'patient', 'bound': bound}
        require(set(row) == {'case','session_status','session','plans_status','plans'}, name)
        require((row['case'],row['session_status'],row['session'],row['plans_status'])
                == (name,status,session,plan_status), name)
        if name == 'published':
            require(len(row['plans']) == 1, name)
            plan = row['plans'][0]
            b1 = fixture('main/01')['patients'][0]['local_appointments'][0]
            require(set(plan) == {'id','item','appointment','version'} and plan['id']
                    and plan['version'] == 1 and plan['item'] == b1['item']
                    and plan['appointment'] == b1['date'], 'patient view')
        else:
            require(row['plans'] == ([] if bound else None), name)
    actions = {
        'main/01':'confirm_existing_appointment', 'controls/assigned':'await_acceptance',
        'controls/accepted':'continue_task', 'controls/no-task':'verify_missing_task',
        'controls/source-down':'request_source'
    }
    require(len(data['staff']) == 5 and {r['fixture'] for r in data['staff']} == set(actions), 'staff')
    for row in data['staff']:
        key = row['fixture']
        source = fixture(key)
        p = source['patients'][0]
        appointments = p['local_appointments']
        owners = [t['owner'] for t in p['task_register'] if t['month'] == '2026-09']
        require(row['tasks_source'] == source['source_status']['tasks']
                and row['appointment'] == (appointments[0]['id'] if appointments else None)
                and row['owner'] == (owners[0] if owners else None)
                and row['next_action'] == actions[key], key)
    pair = data['evidence']
    require(len(pair) == 2, 'missing pair')
    for row, key, decision in zip(pair, ['main/02','controls/swap-target'], ['insufficient','support']):
        doc = fixture(key)['document']
        text = doc['text']
        a,b = row['start'],row['end']
        expected = next(s+'。' for s in text.split('。') if '右肺上叶' in s)
        require((row['fixture'], row['doc_id'], row['version'], row['target'], row['text'])
                == (key,doc['id'],doc['version'],'右肺上叶结节',text), key)
        require(row['decision'] == decision and 0 <= a < b <= len(text)
                and text[a:b] == row['quote'] == expected, key + ' quote')
    require(data['review'] == dict(decision='review',reason='QUOTE_MISMATCH',
                                  quote=None,start=None,end=None), 'review')
    jobs = data['jobs']
    require([j['status'] for j in jobs] == ['queued','running','succeeded','failed'], 'job states')
    require(len({j['job_id'] for j in jobs}) == 4, 'job ids')
    for job in jobs:
        require(set(job) == {'job_id','status','error_code'} and job['error_code'] ==
                ('MODEL_TIMEOUT' if job['status'] == 'failed' else None), 'job failure')


if __name__ == '__main__':
    check(json.loads((HERE / 'examples.json').read_text(encoding='utf8')))
    print('PASS mock only: 4 patient states, 5 staff cases, 2 opposite quotes, review and 4 job states')
