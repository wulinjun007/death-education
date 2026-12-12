#!/usr/bin/env python3
"""把 src/pages/*.html 组装成仓库根目录下的静态页面。

用法：python3 build.py
- 页面正文写在 src/pages/<name>.body.html，用下面的简写引用公共组件：
  {{src:D-01}}   来源按钮            {{pend}}            “来源待补”标记
  {{tag:facts}}  内容类型标记         {{tag:status|文字}} 其他类型的标记
  {{stop:下一节文字|链接}}  节末停留点（三个同等显眼的按钮）
  {{more:文字|链接}}        带箭头的文字链接    {{chev}}  箭头图标
  {{fig:名称}}   内嵌 src/figures/名称.svg（示意图用 CSS 变量着色，深色模式自动适配）
- 来源数据来自 plan/证据表.csv，同时生成 assets/sources.json 和来源中心的条目。
- 方案文档（plan/*.md）用 pandoc 转成 plan-0X.html。
站点没有构建依赖：这个脚本只在维护时运行，发布出去的是纯静态文件。
"""
import csv
import html
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
PAGES = SRC / "pages"
FIGURES = SRC / "figures"
PLAN = ROOT / "plan"
CHECKED = {"src": "2026-12-06"}

SITE = "关于死亡的三件事"
TAGLINE = "人类的遗憾、死亡的表现、死亡的终结"
DRAFT = "内容尚未经专业审阅；不提供医疗建议，也不能用来判断任何人的状况。"
BANNER = ("<strong>原型，内容尚未经专业审阅。</strong>内容经过出处核对，但还没有经过医学、法律和宗教方面的专业审阅。"
          "它不提供医疗建议，也不能用来判断任何人的状况。")

SHAPES = {
    "facts": '<rect x="2" y="2" width="12" height="12" rx="3"/>',
    "lived": '<circle cx="8" cy="8" r="6"/>',
    "belief": '<path d="M8 1.5 15 14H1z"/>',
    "art": '<path d="M8 1 15 8 8 15 1 8z"/>',
    "status": '<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2.6"/>',
}
TYPE_LABEL = {"facts": "事实·研究", "lived": "个人经历", "belief": "文化信念", "art": "艺术表达", "status": "其他"}
TYPE_BY_NAME = {
    "事实·研究": ("facts", "事实·研究"),
    "个人经历": ("lived", "个人经历"),
    "文化信念": ("belief", "文化信念"),
    "文化信念／艺术表达": ("belief", "文化信念／艺术表达"),
    "艺术表达": ("art", "艺术表达"),
    "方法先例": ("status", "方法先例"),
}
X = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
CHEV = '<svg class="chev" viewBox="0 0 12 20" aria-hidden="true"><path d="M2 2l8 8-8 8"/></svg>'
GEAR = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="12" r="2.3"/><circle cx="14" cy="17" r="2.3"/></svg>'
PAUSE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke-width="3"/></svg>'
DOC = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>'
LIST = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'


def e(s):
    return html.escape(str(s if s is not None else ""), quote=True)


def tag(key, label=None):
    return ('<span class="tag tag--%s"><svg class="shape" viewBox="0 0 16 16" aria-hidden="true">%s</svg>%s</span>'
            % (key, SHAPES[key], e(label or TYPE_LABEL[key])))


def src(ev):
    return ('<button type="button" class="src" data-ev="%s" aria-label="查看来源 %s">%s来源 %s</button>'
            % (e(ev), e(ev), DOC, e(ev)))


PEND = '<span class="src src--pending" title="这一句还没有找到可直接引用的依据">' + DOC + '来源待补</span>'


def stop(next_label, next_href):
    return (
        '<div class="stop"><p class="stop-t">读到这里可以停。</p>'
        '<div class="btn-row btn-row--center">'
        '<a class="btn" href="%s">%s</a>'
        '<a class="btn" href="index.html#questions">换个问题</a>'
        '<a class="btn" href="stop.html">离开这里</a>'
        "</div></div>" % (e(next_href), e(next_label))
    )


def expand(fragment, sources):
    def src_sub(m):
        ev = m.group(1)
        return src(ev) if ev in sources else PEND

    def tag_sub(m):
        parts = m.group(1).split("|", 1)
        return tag(parts[0], parts[1] if len(parts) > 1 else None)

    def stop_sub(m):
        label, href = m.group(1).strip(), m.group(2).strip()
        return stop(label, href)

    def more_sub(m):
        text, href = m.group(1).strip(), m.group(2).strip()
        return '<a class="textlink" href="%s">%s%s</a>' % (e(href), e(text), CHEV)

    def fig_sub(m):
        name = m.group(1)
        path = FIGURES / (name + ".svg")
        if not path.exists():
            raise SystemExit("找不到示意图：%s" % path)
        return path.read_text(encoding="utf-8").strip()

    out = fragment
    out = re.sub(r"\{\{src:([A-Z]-\d\d)\}\}", src_sub, out)
    out = re.sub(r"\{\{tag:([a-z]+)(?:\|([^}]*))?\}\}", tag_sub, out)
    out = re.sub(r"\{\{stop:([^}|]*)\|([^}]*)\}\}", stop_sub, out)
    out = re.sub(r"\{\{more:([^|}]*)\|([^}]*)\}\}", more_sub, out)
    out = re.sub(r"\{\{fig:([a-z0-9-]+)\}\}", fig_sub, out)
    out = out.replace("{{pend}}", PEND).replace("{{chev}}", CHEV).replace("{{gear}}", GEAR).replace("{{pause}}", PAUSE)
    left = re.findall(r"\{\{[^}]*\}\}", out)
    if left:
        raise SystemExit("还有没有处理的标记: %s" % sorted(set(left)))
    return out


# ---------- 来源 ----------
def load_sources():
    rows = list(csv.reader(open(PLAN / "02-证据表.csv", encoding="utf-8-sig")))
    head, body = rows[0], rows[1:]
    out = []
    prev = None
    for r in body:
        d = dict(zip(head, r))
        # 表格里写“同上”的格子，在单独打开的一条来源里读者看不到上一行，构建时补成完整内容
        if prev:
            for col in ("适用人群或情境", "限制与反例"):
                if d[col].strip() == "同上":
                    d[col] = prev[col]
        key, label = TYPE_BY_NAME.get(d["内容类型"], ("status", d["内容类型"]))
        url = d["来源链接"] if d["来源链接"].startswith("http") else ""
        out.append({
            "id": d["证据ID"], "theme": d["主题"], "chapter": d["拟用章节"], "claim": d["内容主张"],
            "type": d["内容类型"], "typeKey": key, "typeLabel": label, "stype": d["资料类型"],
            "source": d["来源"], "url": url, "date": d["来源日期"], "apply": d["适用人群或情境"],
            "limit": d["限制与反例"], "level": d["核对层级"], "review": d["审阅状态"], "checked": CHECKED["src"],
        })
        prev = d
    return out


LEVEL_SHORT = {"T1": "T1 已读原页或摘要", "T2": "T2 只核实题录", "T3": "T3 待核实"}


def source_list(sources):
    parts = []
    for s in sources:
        lk = re.match(r"T\d", s["level"]).group(0)
        link = ('<a href="%s" target="_blank" rel="noopener noreferrer">%s</a>'
                % (e(s["url"]), e(s["url"].replace("https://", "").replace("http://", "")[:96]))) if s["url"] else "这条还没有可用的链接。"
        parts.append(
            '<article class="ev" id="%s" data-theme="%s" data-level="%s">'
            '<div class="ev-head"><div class="ev-top"><span class="ev-id">%s</span><span class="ev-theme">%s · %s</span>%s<span class="lvl%s">%s</span></div>'
            '<p class="ev-claim">%s</p></div>'
            '<details><summary>来源、适用情境与限制%s</summary><div class="ev-body"><dl>'
            '<dt>来源与日期</dt><dd>%s（%s）</dd><dd>%s</dd>'
            '<dt>资料类型</dt><dd>%s</dd>'
            '<dt>适用人群或情境</dt><dd>%s</dd>'
            '<dt>限制与反例</dt><dd>%s</dd>'
            '<dt>核对与审阅</dt><dd>%s。核对日期 <span class="nw">%s</span>。审阅状态：%s</dd>'
            "</dl></div></details></article>"
            % (e(s["id"]), e(s["theme"]), lk, e(s["id"]), e(s["theme"]), e(s["chapter"]), tag(s["typeKey"], s["typeLabel"]),
               " lvl--t3" if lk == "T3" else "", LEVEL_SHORT[lk], e(s["claim"]), CHEV,
               e(s["source"]), e(s["date"]), link, e(s["stype"]), e(s["apply"]), e(s["limit"]),
               e(s["level"]), s["checked"], e(s["review"]))
        )
    return "\n".join(parts)


# ---------- 方案文档 ----------
PLAN_DOCS = [
    ("00-README.md", "plan.html", "00", "总览"),
    ("01-项目定义.md", "plan-01.html", "01", "项目定义"),
    ("02-证据地图.md", "plan-02.html", "02", "证据地图"),
    ("03-信息架构与用户路径.md", "plan-03.html", "03", "信息架构与用户路径"),
    ("04-章节样板.md", "plan-04.html", "04", "章节样板"),
    ("05-首版实施方案.md", "plan-05.html", "05", "首版实施方案"),
    ("06-验证方案.md", "plan-06.html", "06", "验证方案"),
]


def md_to_html(path):
    out = subprocess.run(["pandoc", "-f", "gfm", "-t", "html5", "--wrap=none", str(path)],
                         capture_output=True, text=True, check=True).stdout
    # 页面已经有一级标题，文档里重复的那个去掉；其余标题层级不变
    out = re.sub(r"<h1[^>]*>.*?</h1>\s*", "", out, count=1, flags=re.S)
    out = re.sub(r"<h1( [^>]*)?>", r"<h3\1>", out).replace("</h1>", "</h3>")  # 文档里再出现的一级标题（例如样板里的页面文案）降为三级
    out = out.replace("<table>", '<div class="tscroll"><table>').replace("</table>", "</table></div>")
    for md, href, _, _ in PLAN_DOCS:
        out = out.replace("<code>%s</code>" % md, '<a href="%s">%s</a>' % (href, md))
    out = out.replace("<code>02-证据表.md</code>", '<a href="sources.html">02-证据表.md</a>')
    out = out.replace("<code>02-证据表.csv</code>", '<a href="plan/02-证据表.csv">02-证据表.csv</a>')
    return out


def toc(fragment):
    heads = re.findall(r'<h2 id="([^"]+)"[^>]*>(.*?)</h2>', fragment, re.S)
    if not heads:
        return ""
    items = "".join('<li><a href="#%s">%s</a></li>' % (e(i), re.sub(r"<[^>]+>", "", t).strip()) for i, t in heads)
    return '<nav class="toc" aria-label="本文目录"><h2>本文目录</h2><ol>%s</ol></nav>' % items


# ---------- 页面外壳 ----------
NAV_ITEMS = [
    ("regret.html", "遗憾"), ("dying.html", "表现"), ("ending.html", "终结"), ("tools.html", "工具"),
    ("sources.html", "来源"), ("resources.html", "全球资源"), ("about.html", "关于"),
]
ALL_PAGES = [
    ("index.html", "首页"), ("regret.html", "人类的遗憾"), ("dying.html", "死亡的表现"), ("ending.html", "死亡的终结"),
    ("science.html", "科学专题"), ("tools.html", "工具箱"), ("cards.html", "谈话卡"), ("ahead.html", "照护愿望"),
    ("after.html", "身后清单"), ("sources.html", "来源中心"), ("resources.html", "全球相关内容与 GitHub 项目"),
    ("support.html", "支持资源"), ("about.html", "关于本站"), ("plan.html", "项目方案"),
]


def nav(current):
    links = "".join('<li><a href="%s"%s>%s</a></li>' % (h, ' aria-current="page"' if h == current else "", e(t)) for h, t in NAV_ITEMS)
    return (
        '<header class="nav"><nav class="nav-inner" aria-label="主导航">'
        '<a class="nav-brand" href="index.html">%s</a>'
        '<ul class="nav-links">%s</ul>'
        '<div class="nav-actions">'
        '<a class="nav-btn nav-support-btn" href="support.html">支持资源</a>'
        '<button type="button" class="nav-btn nav-settings-btn" data-open="settings">%s设置</button>'
        '<a class="nav-btn nav-btn--accent" href="stop.html">%s暂停</a>'
        '<button type="button" class="nav-btn nav-menu-btn" data-open="menu" aria-label="打开目录">%s目录</button>'
        "</div></nav></header>"
        % (e(SITE), links, GEAR, PAUSE, LIST)
    )


def menu_dialog(current):
    menu = "".join('<li><a href="%s"%s>%s</a></li>' % (h, ' aria-current="page"' if h == current else "", e(t)) for h, t in ALL_PAGES)
    return (
        '<dialog id="menu" class="sheet" aria-labelledby="menu-title"><div class="sheet-inner">'
        '<div class="sheet-head"><h2 id="menu-title">目录</h2>'
        '<button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭目录">%s</button></div>'
        '<ul class="menu-list">%s</ul></div></dialog>' % (X, menu)
    )


DIALOGS = (
    '<dialog id="settings" class="sheet" aria-labelledby="settings-title"><div class="sheet-inner">'
    '<div class="sheet-head"><h2 id="settings-title">设置</h2>'
    '<button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭设置">%s</button></div>'
    '<div class="field"><span class="fl" id="fl-theme">外观</span><div class="seg" role="group" aria-labelledby="fl-theme">'
    '<label><input type="radio" name="d3-theme" value="system" data-set="theme"><span>跟随系统</span></label>'
    '<label><input type="radio" name="d3-theme" value="light" data-set="theme"><span>浅色</span></label>'
    '<label><input type="radio" name="d3-theme" value="dark" data-set="theme"><span>深色</span></label></div></div>'
    '<div class="field"><span class="fl" id="fl-motion">动效</span><div class="seg" role="group" aria-labelledby="fl-motion">'
    '<label><input type="radio" name="d3-motion" value="system" data-set="motion"><span>跟随系统</span></label>'
    '<label><input type="radio" name="d3-motion" value="reduce" data-set="motion"><span>减少动态</span></label></div></div>'
    '<div class="field"><span class="fl" id="fl-font">字号</span><div class="seg" role="group" aria-labelledby="fl-font">'
    '<label><input type="radio" name="d3-font" value="system" data-set="font"><span>标准</span></label>'
    '<label><input type="radio" name="d3-font" value="large" data-set="font"><span>大</span></label>'
    '<label><input type="radio" name="d3-font" value="larger" data-set="font"><span>特大</span></label></div></div>'
    '<div class="field"><label class="switch"><input type="checkbox" data-set="plain"><span class="sw" aria-hidden="true"></span><b>纯文字模式</b></label>'
    '<p class="small" style="margin:.5rem 0 0">去掉材质、阴影和颜色，只留文字、形状和边框。信息内容完全相同。</p></div>'
    '<div class="field"><span class="fl">保存在这台设备上的内容</span>'
    '<p class="small" style="margin:0 0 .7rem">阅读位置、写给自己的笔记、看过的来源和这些设置，只保存在这台设备的这个浏览器里，不会上传。</p>'
    '<button type="button" class="btn btn--plain btn--danger" data-clear>清除本机数据</button></div>'
    "</div></dialog>"
    '<dialog id="source" class="sheet" aria-labelledby="source-title"><div class="sheet-inner">'
    '<div class="sheet-head"><h2 id="source-title">来源</h2>'
    '<button type="button" class="sheet-close" data-close data-autofocus aria-label="关闭">%s</button></div>'
    '<p>在阅读页点句子后面的“来源”按钮，这里会显示这条说法的出处、适用范围和核对情况。</p>'
    '<p><a href="sources.html">全部依据都列在来源中心</a>。</p>'
    "</div></dialog>"
) % (X, X)

BOOT = (
    "<script>(function(){try{var s=JSON.parse(localStorage.getItem('d3.settings')||'{}'),d=document.documentElement;"
    "if(s.theme)d.setAttribute('data-theme',s.theme);if(s.motion==='reduce')d.setAttribute('data-motion','reduce');"
    "if(s.plain)d.setAttribute('data-plain','1');if(s.font)d.setAttribute('data-font',s.font);}catch(e){}})();</script>"
)


def localnav(items):
    links = "".join('<a href="#%s">%s</a>' % (e(i), e(t)) for i, t in items)
    return '<nav class="localnav" aria-label="本页章节"><div class="localnav-inner">%s</div></nav>' % links


def shell(title, description, body, current, track=False, local=None, article=False):
    menu_links = "".join('<li><a href="%s">%s</a></li>' % (h, e(t)) for h, t in ALL_PAGES)
    return """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>%s</title>
<meta name="description" content="%s">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/app.css">
%s
</head>
<body%s data-title="%s"%s>
<a class="skip" href="#main">跳到主内容</a>
<div class="draft"><p>%s <a href="about.html#review">了解详情</a></p></div>
%s
%s
<main id="main" tabindex="-1">
%s
</main>
<footer class="footer"><div class="wrap wrap--narrow">
<ul class="footer-links">%s</ul>
<p>%s · %s。%s</p>
<p>没有账号，没有追踪脚本。阅读位置和笔记只保存在你自己的设备上。<a href="about.html#privacy">隐私说明</a></p>
<p>核对日期：来源 2026-12-06；全球资源、GitHub 项目与影像 2026-12-13。</p>
</div></footer>
<div class="bar">
<a class="bar-item" href="stop.html">%s暂停</a>
<a class="bar-item" href="support.html">支持资源</a>
<button type="button" class="bar-item" data-open="settings">%s设置</button>
</div>
%s
<script src="assets/app.js" defer></script>
</body>
</html>
""" % (e(title), e(description), BOOT, ' class="page-article"' if article else "", e(SITE), ' data-track="1"' if track else "", BANNER, nav(current),
       local or "", body, menu_links, e(SITE), e(TAGLINE), e(DRAFT), PAUSE, GEAR, DIALOGS + menu_dialog(current))


def main():
    sources = load_sources()
    (ROOT / "assets").mkdir(exist_ok=True)
    json.dump(sources, open(ROOT / "assets" / "sources.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    ids = {s["id"] for s in sources}

    spec = [
        # 文件, 标题, 说明, 导航高亮, 记录阅读位置, 本页章节导航
        ("index", "关于死亡的三件事 — %s" % TAGLINE,
         "一个面向成年公众的中文死亡教育网站原型：人类的遗憾、死亡的表现、死亡的终结。分清哪些是事实、是谁的经历、是哪种信念，然后自己决定接下来做什么。",
         None, False, None),
        ("regret", "人类的遗憾 — %s" % SITE, "哪些说法来自研究，哪些是一位从业者的归纳；同一个遗憾可以分开来看的四个部分；相反的遗憾会并存。",
         "regret.html", True, [("s1", "① 一个遗憾里有什么"), ("s2", "② 不同的说法"), ("s3", "③ “五大遗憾”"), ("s4", "④ 如果我想回应")], True),
        ("dying", "死亡的表现 — %s" % SITE, "临终前身体可能发生哪些变化、为什么没有时间表、身边人的反应、可以问照护团队的问题，以及死亡在医学上怎样判定。%s" % DRAFT,
         "dying.html", True, [("care", "我正在照护家人"), ("s1", "① 临终前的变化"), ("s2", "② 死亡如何判定"), ("s3", "③ 身边人的感受"), ("s4", "④ 照护与沟通")], True),
        ("ending", "死亡的终结 — %s" % SITE, "生命如何结束，以及结束之后留下什么：法律与事务、关系与社会影响、宗教与哲学的回答，以及我们知道什么、不知道什么。%s" % DRAFT,
         "ending.html", True, [("s1", "① 生命功能如何停止"), ("s2", "② 法律与事务"), ("s3", "③ 关系与社会影响"), ("s4", "④ 宗教与哲学"), ("s5", "⑤ 知道与不知道")], True),
        ("science", "科学专题：人类能否消灭死亡 — %s" % SITE, "寿命上限是不是固定的？这是一个正在争论的科学问题。这个专题只讨论寿命和衰老，不回答“死后”。",
         "science.html", True, None, True),
        ("tools", "工具箱：谈话卡、照护愿望、身后清单与词表 — %s" % SITE, "四件可以在本机使用的工具：24 张谈话卡、照护愿望工作纸、身后清单和十个常用词。不需要账号，不上传。",
         "tools.html", False, [("tools", "四件工具"), ("words", "十个词"), ("from", "这些工具从哪里来")], True),
        ("cards", "谈话卡：24 个问题 — %s" % SITE, "24 张谈话卡，分记忆、关系、愿望、想象四组。抽一张或整副打印，附主持原则与停止规则。",
         "tools.html", False, None, True),
        ("ahead", "照护愿望 — %s" % SITE, "五个问题，帮你把重病或临终时的愿望说清楚，并让该知道的人知道。只保存在本机，可导出或打印；不是法律文件。",
         "tools.html", False, None, True),
        ("after", "身后清单 — %s" % SITE, "亲人去世后要确认和要问的事，按医疗、法律与事务、数字账号、告别与遗物四组列出。勾选进度只存本机。",
         "tools.html", False, None, True),
        ("sources", "来源中心 — %s" % SITE, "站内每一条事实陈述的依据：内容主张、来源、适用情境、限制与反例、核对层级和审阅状态。",
         "sources.html", False, None),
        ("resources", "全球相关内容与 GitHub 项目 — %s" % SITE, "世界各地在做死亡教育、临终讨论和哀伤支持的公开资源，以及 GitHub 上相关的开源项目。每一条都核对过链接。",
         "resources.html", False, None),
        ("support", "支持资源 — %s" % SITE, "如果你现在很难受，或者正在照护临终的家人：可以联系谁。这个网站不是危机干预服务。",
         "support.html", False, None, True),
        ("about", "关于本站 — %s" % SITE, "这个网站想做什么、不做什么；四种内容标记怎样读；隐私；审阅记录。%s" % DRAFT,
         "about.html", False, None, True),
        ("stop", "你停在这里也可以 — %s" % SITE, "随时可以停。导出你看过的来源，找到支持资源，或者就这样离开。",
         None, False, None),
    ]
    written = []
    for row in spec:
        name, title, desc, current, track, local = row[:6]
        article = row[6] if len(row) > 6 else False
        fragment = (PAGES / ("%s.body.html" % name)).read_text(encoding="utf-8")
        if name == "sources":
            fragment = fragment.replace("{{srclist}}", source_list(sources))
        body = expand(fragment, ids)
        left = re.findall(r"\{\{[^}]*\}\}", body)
        if left:
            raise SystemExit("%s 还有未处理的标记: %s" % (name, sorted(set(left))))
        full = shell(title, desc, body, current, track, localnav(local) if local else "", article)
        (ROOT / ("%s.html" % name)).write_text(full, encoding="utf-8")
        written.append("%s.html" % name)

    # 方案文档
    plan_index = (PAGES / "plan.body.html").read_text(encoding="utf-8")
    for md, href, num, title in PLAN_DOCS:
        if md == "00-README.md":
            continue
        frag = md_to_html(PLAN / md)
        body = ('<div class="wrap wrap--narrow doc"><article class="doc">'
                '<p class="crumb"><a href="plan.html">项目方案</a><span class="sep">›</span><span>%s</span></p>'
                '<h1>%s</h1><p class="muted" style="font-size:.92rem;margin-bottom:1.6rem">原始文件：<a href="plan/%s">%s</a> · 写于 2026-12-06</p>'
                '%s%s</article></div>' % (e(num), e(title), e(md), e(md), toc(frag), frag))
        (ROOT / href).write_text(shell("%s — 项目方案 — %s" % (title, SITE), "项目方案文档：%s。%s" % (title, DRAFT), body, None, False, "", True), encoding="utf-8")
        written.append(href)
    body = expand(plan_index, ids)
    (ROOT / "plan.html").write_text(shell("项目方案 — %s" % SITE, "这个网站的项目方案：项目定义、证据地图、信息架构、章节样板、实施方案和验证方案。%s" % DRAFT, body, None, False, "", True), encoding="utf-8")
    written.append("plan.html")
    print("已生成 %d 个页面：%s" % (len(written), ", ".join(written)))
    print("来源条目：%d 条" % len(sources))


if __name__ == "__main__":
    main()
