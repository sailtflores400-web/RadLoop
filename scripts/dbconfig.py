"""Validate only this kit's private, generated database settings. Never echo secrets."""
from pathlib import Path
import os, re, secrets, subprocess, sys
config=Path('.local/db.env')
keys=('RADLOOP_OWNER_PASSWORD','RADLOOP_APP_PASSWORD')
port='RADLOOP_DB_PORT'

def init():
    config.parent.mkdir(mode=0o700,exist_ok=True)
    if config.is_symlink():
        raise ValueError
    if not config.exists():
        with config.open('x',encoding='ascii') as stream:
            os.chmod(config,0o600)
            for name in keys:
                print(name+'='+secrets.token_hex(32),file=stream)
            print(port+'=5432',file=stream)

def load():
    if config.is_symlink() or not config.is_file():
        raise ValueError
    cfg={}
    for line in config.read_text(encoding='ascii').splitlines():
        if not line or line.startswith('#'):
            continue
        k,sep,v=line.partition('=')
        if not sep or k in cfg or k not in (*keys,port):
            raise ValueError
        cfg[k]=v
    if set(cfg)!=set((*keys,port)) or not all(re.fullmatch('[a-f0-9]{64}',cfg[k]) for k in keys):
        raise ValueError
    if cfg[keys[0]]==cfg[keys[1]] or not re.fullmatch(r'[1-9][0-9]{0,4}',cfg[port]) or int(cfg[port])>65535:
        raise ValueError
    return cfg

def host(cfg):
    # Keep the password out of argv. Do not inherit another PostgreSQL service config.
    env={k:v for k,v in os.environ.items() if not k.startswith(('PG','RADLOOP_'))}
    env.update(PGPASSWORD=cfg[keys[1]],PGCONNECT_TIMEOUT='5')
    sql="SELECT current_database(), current_user, rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user"
    cmd=['psql','-w','-X','-At','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',cfg[port],'-U','radloop_app','-d','radloop','-c',sql]
    try:
        p=subprocess.run(cmd,env=env,capture_output=True,text=True,timeout=10)
    except (OSError,subprocess.TimeoutExpired):
        sys.exit('宿主机 psql 不可用或连接超时，请检查客户端和映射端口')
    if p.returncode or p.stdout.strip()!='radloop|radloop_app|f|f|f':
        sys.exit('宿主机连接、库名、账号或角色属性不符合预期')
    print('宿主机 SQL 检查通过。应用实例归属、迁移和业务授权仍须通过 API 与 Worker 实测。')

if __name__=='__main__':
    try:
        action=sys.argv[1]
        if action=='init':
            init()
        data=load()
        if action=='host-check':
            host(data)
        elif action=='init':
            print('本机配置格式校验通过，未覆盖已有凭据。尚未连接数据库。')
        elif action!='validate':
            raise ValueError
    except (ValueError,OSError,IndexError):
        sys.exit('配置不完整、重复或格式不符合模板。请核对 .local/db.env；保留已有卷和原凭据。')
