import os, json, sys, re, time
from lab import Lab, E, L
from playwright.sync_api import sync_playwright, expect

a = Lab(os.getenv("STAGE", "poc"), os.environ["LAB_DB"])
keys = json.loads((L / (a.db + "-actors.json")).read_text())
base = "http://127.0.0.1:" + os.environ["WEB_PORT"] + "/"
out = E / "04_frontend"
tag = a.db


def seen(p, text):
    expect(p.get_by_text(text, exact=True).first).to_be_visible(timeout=9000)


def click(p, name):
    p.get_by_role("button", name=name, exact=True).click(timeout=8000)


def check(q, expected):
    result = a.psql(q)
    print("db", q, result, flush=True)
    assert result == expected


def snap(p, name):
    p.wait_for_timeout(300)
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth"), name
    p.screenshot(path=out / "screenshots" / f"{tag}-{name}.png", full_page=True)


def mark(k, t):
    print(k, t, flush=True)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
    print("Chromium", b.version)
    pages = []

    def page(mobile=False):
        p = b.new_context(
            viewport=dict(width=390, height=844) if mobile else dict(width=1440, height=900), locale="zh-CN"
        ).new_page()
        pages.append(p)

        def log(r):
            if "/api/" in r.url:
                print("net", r.request.method, r.url.split("/api/")[1].split("?")[0], r.status, flush=True)

        p.on("response", log)
        p.on("pageerror", lambda e: print("pageerror", type(e).__name__))
        p.on(
            "console",
            lambda m: print("console", m.type, re.sub(r"[^a-zA-Z0-9 ]", "", m.text[:60])) if m.type == "error" else None,
        )
        p.goto(base)
        return p

    def staff(k):
        p = page()
        p.locator("#identity").fill(keys[k]["username"])
        p.locator("#proof").fill(keys[k]["password"])
        click(p, "登录工作台")
        seen(p, "当前可见事项")
        expect(p.locator(".livequote")).to_have_count(0)
        snap(p, k+"-home")
        if k=="doctor_a":
            p.set_viewport_size({"width":390,"height":844})
            snap(p,"home-mobile")
            p.set_viewport_size({"width":1440,"height":900})
            p.wait_for_timeout(400)
            p.get_by_role("button", name="收起菜单").click()
            p.get_by_role("button", name="展开菜单").click()
            p.get_by_role("button", name="待核实登记", exact=False).first.click()
            expect(p.get_by_role("button",name="打开事项")).to_have_count(1)
            p.get_by_role("button",name="打开事项").click()
            seen(p, "沿用预约并补登记")
        else:
            p.get_by_text("事项处理",exact=True).first.click()
        seen(p, "随访核查")
        return p

    def call(p, label, status):
        with p.expect_response(lambda r: "/rad/plans/" in r.url and r.request.method == "POST", timeout=8000) as result:
            click(p, label)
        assert result.value.status == status, (label, result.value.status)
        if status == 200:
            assert "version" in result.value.json()

    try:
        d = staff("doctor_a")
        expect(d).to_have_url(re.compile(r"/staff/doctor/review\?plan="))
        click(d, "返回全部事项")
        expect(d.locator(".livequote")).to_have_count(2)
        snap(d, "before")
        seen(d, "沿用预约并补登记")
        mark("E01", "staff authenticated")
        assert d.evaluate("fetch('/api/v1/rad/session').then(r=>r.json()).then(s=>s.role)") == "doctor"
        mark("E03", "session doctor")
        stale = staff("doctor_a")
        seen(stale, "沿用预约并补登记")
        call(d, "沿用预约并补登记", 200)
        seen(d, "发布给患者")
        check("select count(*) from task where not closed and owner is null", "1")
        snap(d, "registered")
        mark("E04", "one open")
        call(stale, "沿用预约并补登记", 409)
        seen(stale, "状态已变化，请重新核对")
        snap(stale, "conflict")
        manager = staff("manager_a")
        call(manager, "分派给李护士", 200)
        check("select count(*) from task where nominee is not null and owner is null", "1")
        n = staff("nurse_a")
        call(n, "签收任务", 200)
        seen(n, "转交给王护士")
        check("select alias from staff join task on task.owner=staff.uid where not closed", "李护士")
        mark("E05", "assigned and signed")
        prev = staff("nurse_a")
        seen(prev, "登记已联系")
        call(n, "转交给王护士", 200)
        other = staff("nurse_b")
        click(other, "拒绝转交")
        seen(other, "拒绝后，任务仍由原责任人负责。")
        click(other, "取消")
        check("select count(*) from handover where state='pending'", "1")
        call(other, "接收转交", 200)
        call(prev, "登记已联系", 403)
        seen(prev, "无权执行此操作，已刷新")
        seen(prev, "暂无待处理事项")
        check("select alias from staff join task on task.owner=staff.uid where not closed", "王护士")
        check("select count(*) from receipt", "0")
        snap(prev, "forbidden")
        mark("E11", "old owner 403, no write")
        d.reload()
        seen(d, "发布给患者")
        call(d, "发布给患者", 200)
        check("select count(*) from plan where state='published'", "1")
        patient = page(True)
        click(patient, "前往患者登录")
        patient.locator("#identity").fill("1")
        click(patient, "获取验证码")
        seen(patient, "请检查输入格式")
        k = keys["patient_a"]
        patient.locator("#identity").fill(k["phone"])
        click(patient, "获取验证码")
        seen(patient, "验证码已发送至本地测试收件箱")
        patient.locator("#proof").fill((L / "inbox" / k["phone"]).read_text())
        click(patient, "登录随访")
        seen(patient, "请先核验绑定就诊档案")
        mark("E02", "otp login unbound")
        patient.locator("#ticket").fill(k["ticket"])
        click(patient, "核对档案")
        seen(patient, "确认绑定")
        click(patient, "确认绑定")
        seen(patient, "确认收到")
        patient.reload()
        seen(patient, "确认收到")
        snap(patient, "plan")
        mark("E06", "published on mobile")
        assert d.evaluate("fetch('/api/v1/rad/session').then(r=>r.json()).then(s=>s.role)") == "doctor"
        assert patient.evaluate("fetch('/api/v1/rad/session').then(r=>r.json()).then(s=>s.role)") == "patient"
        mark("E10", "separate contexts")
        call(patient, "确认收到", 200)
        seen(patient, "已确认收到")
        check("select count(*) from receipt where kind='ack'", "1")
        mark("E07", "one ack")
        patient.reload()
        seen(patient, "已确认收到")
        snap(patient, "ack")
        mark("E08", "reload")
        click(patient, "退出登录")
        seen(patient, "患者登录")
        expect(patient.get_by_text("已确认收到")).to_have_count(0)
        snap(patient, "logout")
        mark("E09", "cleared")
        # A second plan owned by this doctor has a distinct document.
        first = int(keys["patient_a"]["plan"])
        second = a.psql(
            f"insert into plan(patient,target,period,revision,state,source_ok,version) select patient,'新目标','2028-06',1,'pending',true,0 from plan where id={first} returning id"
        )
        a.psql(f"insert into document(plan,ref,revision,body) values({int(second)},'Extra',1,'单独的第二条引文')")
        d.reload()
        first_card = d.locator(f'section[data-plan="{first}"] .livequote')
        second_card = d.locator(f'section[data-plan="{second}"] .livequote')
        expect(first_card).to_have_count(2)
        expect(second_card).to_have_count(1)
        expect(second_card).to_contain_text("单独的第二条引文")
        assert all("单独的第二条引文" not in t for t in first_card.all_text_contents())
        mark("MULTI", "two plans, distinct quotes")
        click(d, "任务清单")
        expect(d).to_have_url(base + "#/staff/doctor/tasks")
        field = d.get_by_placeholder("筛选档案号、目标、轮次或状态")
        field.fill("新目标")
        d.locator("form button[type=submit]").click()
        expect(d.get_by_role("button", name="查看事项")).to_have_count(1)
        snap(d, "filter")
        d.set_viewport_size({"width": 390, "height": 844})
        snap(d, "narrow")
        d.set_viewport_size({"width": 1440, "height": 900})
        click(d, "查看事项")
        expect(d.locator(".livequote")).to_have_count(1)
        expect(d.locator(".livequote")).to_contain_text("单独的第二条引文")
        click(d, "返回全部事项")
        expect(d.locator(".livequote")).to_have_count(3)
        mark("F_LIST", "filter, open, restore")
        admin = page()
        admin.locator("#identity").fill(keys["admin_a"]["username"])
        admin.locator("#proof").fill(keys["admin_a"]["password"])
        click(admin, "登录工作台")
        seen(admin, "系统管理")
        seen(admin, "就绪检查通过")
        snap(admin, "admin-home")
        admin.locator(".app-menu").get_by_text("我的账号",exact=True).first.click()
        seen(admin,"当前身份")
        expect(admin.locator(".livequote")).to_have_count(0)
        admin.goto(base + "#/staff/doctor")
        expect(admin).to_have_url(base + "#/staff/admin")
        expect(admin.locator(".livequote")).to_have_count(0)
        mark("F_ADMIN", "admin isolated from clinical routes")
        click(stale, "退出登录")
        seen(stale, "工作人员登录")
        stale.locator("#identity").fill(keys["manager_a"]["username"])
        stale.locator("#proof").fill(keys["manager_a"]["password"])
        click(stale, "登录工作台")
        expect(stale).to_have_url(base + "#/staff/manager")
        seen(stale, "当前可见事项")
        expect(stale.locator(".livequote")).to_have_count(0)
        mark("F_SWITCH", "doctor to manager in one tab")
        a.stop()
        try:
            d.reload()
            seen(d, "服务暂时不可用，请稍后重试")
            snap(d, "unavailable")
            mark("E12", "actual stopped API")
        finally:
            a.start()
        print("BROWSER OK")
    finally:
        b.close()
