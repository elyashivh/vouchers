import sys
from playwright.sync_api import sync_playwright
out=sys.argv[1]
with sync_playwright() as p:
    b=p.chromium.launch(); errs=[]
    def page(q="",dark=False):
        c=b.new_context(viewport={"width":390,"height":844},device_scale_factor=2,color_scheme="dark" if dark else "light",service_workers="block"); g=c.new_page(); g.set_default_timeout(4000)
        g.on("pageerror",lambda e:errs.append(str(e))); g.goto("http://127.0.0.1:8123/tests/demo.html"+q); return g
    g=page("?login"); g.fill("[name=name]","א"); g.fill("[name=password]","bad"); g.click("text=כניסה"); g.wait_for_selector(".error:visible"); g.screenshot(path=out+"/login.png"); g.fill("[name=password]","ok"); g.click("text=כניסה"); g.wait_for_selector(".ticket")
    assert g.locator(".ticket").count()==4 and "780.50" in g.inner_text(".total"), g.inner_text(".total")
    assert "תו לחג" in g.locator(".ticket").first.inner_text(); assert g.locator(".ticket b b").count()==0
    g.wait_for_timeout(300); g.screenshot(path=out+"/wallet.png")
    g.fill("#q","פוקס"); assert g.locator(".ticket").count()==1; g.click(".ticket"); g.wait_for_selector(".hero"); g.screenshot(path=out+"/detail.png")
    g.click("text=עדכון יתרה"); g.fill("[name=n]","200"); g.click("form .primary"); assert "ביתרה יש רק" in g.inner_text(".result")
    g.fill("[name=n]","45.90"); g.screenshot(path=out+"/balance.png"); g.click("form .primary"); g.wait_for_selector("#toast button"); assert g.evaluate("db[0].balance")==134.6
    g.click("#toast button"); g.wait_for_function("db[0].balance===180.5")
    # conflict
    g.click(".ticket"); g.click("text=עדכון יתרה"); g.evaluate("db[0].balance=100;db[0].version++"); g.click("text=כמה נשאר"); g.fill("[name=n]","90"); g.click("form .primary"); g.wait_for_selector("text=השובר השתנה בינתיים"); assert g.evaluate("db[0].balance")==100; g.click("[data-ok]"); g.wait_for_function("db[0].balance===90")
    # open link, come back, asked; close; asked once more; then not
    back=lambda: g.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    g.click(".ticket"); g.click("text=פתיחת השובר"); g.evaluate("document.querySelector('a.button').addEventListener('click',e=>e.preventDefault())"); g.click("a.button"); back(); g.wait_for_selector("text=השתמשת בשובר?"); g.screenshot(path=out+"/ask.png"); g.click("[data-close]"); back(); g.wait_for_selector("text=השתמשת בשובר?"); g.click("[data-close]"); back(); g.wait_for_timeout(200); assert not g.evaluate("sheet.open")
    # paste
    g.click("#add"); g.fill("textarea",'מתנה! BUYME בשווי 300 ש"ח קוד 123456789012 https://buyme.example/g/1'); g.click("text=מילוי הפרטים"); assert g.input_value("[name=original_amount]")=="300" and g.input_value("[name=expires_on]")==""; g.wait_for_timeout(100); g.screenshot(path=out+"/form.png")
    g.fill("[name=name]","חדש"); g.fill("[name=notes]","קוד 1234567890"); g.click("form .primary"); assert "לא מוצפן" in g.inner_text("dialog .error"); g.fill("[name=notes]",""); g.click("form .primary"); g.wait_for_selector("text=לשמור בכל זאת"); g.click("text=לשמור בכל זאת"); g.wait_for_function("db.length===7"); assert "123456789012" not in g.evaluate("JSON.stringify(saved)")
    g.click("text=ארכיון"); assert g.locator(".ticket").count()==2; g.click("text=שובר ישן"); g.wait_for_selector("text=להאריך תוקף"); g.click("[data-a=delete]"); g.click("[data-ok]"); g.wait_for_function("db.length===6")
    g.click("#settings"); g.wait_for_selector("text=ייצוא לקובץ"); g.screenshot(path=out+"/settings.png")
    with g.expect_download() as d: g.click("[data-export]")
    assert "חדש" in open(d.value.path(),encoding="utf-8").read()
    assert g.evaluate("document.documentElement.scrollWidth<=innerWidth")
    d2=page(dark=True); d2.wait_for_selector(".ticket"); d2.wait_for_timeout(300); d2.screenshot(path=out+"/dark.png")
    assert not errs,errs; print("UI OK")
