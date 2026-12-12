#!/usr/bin/env python3
"""发布前自查：内部链接、锚点、重复 ID、标题层级、标签闭合、来源按钮。"""
import json, pathlib, re, sys
from html.parser import HTMLParser

ROOT = pathlib.Path(__file__).resolve().parent.parent
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
sources = {s["id"] for s in json.load(open(ROOT / "assets/sources.json", encoding="utf-8"))}


class P(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids, self.heads, self.stack, self.errors, self.hrefs, self.srcs, self.labels = [], [], [], [], [], [], []
        self.lang = None; self.title = ""
        self.in_title = False
        self.imgs_without_alt = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a: self.ids.append(a["id"])
        if re.fullmatch(r"h[1-6]", tag): self.heads.append(int(tag[1]))
        if tag == "html": self.lang = a.get("lang")
        if tag == "title": self.in_title = True
        if tag == "a" and a.get("href"): self.hrefs.append(a["href"])
        if tag == "link" and a.get("href"): self.hrefs.append(a["href"])
        if tag == "img" and "alt" not in a: self.imgs_without_alt += 1
        if tag == "button" and a.get("class", "").split()[0:1] == ["src"] and a.get("data-ev") not in sources:
            self.errors.append("来源按钮没有数据: %s" % a.get("data-ev"))
        if tag not in VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID: self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag == "title": self.in_title = False
        if tag in VOID: return
        if self.stack and self.stack[-1] == tag: self.stack.pop()
        elif tag in self.stack:
            # 有未闭合的标签被跳过
            skipped = []
            while self.stack and self.stack[-1] != tag: skipped.append(self.stack.pop())
            if self.stack: self.stack.pop()
            self.errors.append("闭合 %s 之前有未闭合的标签: %s" % (tag, skipped))
        else:
            self.errors.append("多余的结束标签: %s" % tag)

    def handle_data(self, data):
        if self.in_title: self.title += data


pages = {}
problems = 0
for f in sorted(ROOT.glob("*.html")):
    p = P(); p.feed(f.read_text(encoding="utf-8")); p.close()
    pages[f.name] = p
    dup = sorted({i for i in p.ids if p.ids.count(i) > 1})
    skipped = [(p.heads[i], p.heads[i + 1]) for i in range(len(p.heads) - 1) if p.heads[i + 1] > p.heads[i] + 1]
    first = p.heads[0] if p.heads else None
    h1 = p.heads.count(1)
    issues = list(p.errors)
    if dup: issues.append("重复 ID: %s" % dup)
    if len(p.stack): issues.append("未闭合: %s" % p.stack)
    if h1 != 1: issues.append("一级标题数量 = %d" % h1)
    if first != 1: issues.append("第一个标题不是 h1: %s" % first)
    if skipped: issues.append("标题跳级: %s" % skipped[:4])
    if p.lang != "zh-CN": issues.append("lang = %s" % p.lang)
    if not p.title.strip(): issues.append("没有标题")
    for h in p.hrefs:
        if h.startswith(("http:", "https:", "mailto:", "data:", "tel:")) or h == "": continue
        if h.startswith("#"):
            if h[1:] not in p.ids: issues.append("本页锚点不存在: %s" % h)
            continue
        target, _, frag = h.partition("#")
        if ".." in target or target.startswith("/"): issues.append("非相对链接: %s" % h); continue
        t = ROOT / target
        if not t.exists(): issues.append("文件不存在: %s" % h); continue
        if frag and t.suffix == ".html":
            tp = pages.get(t.name) or P()
            if t.name not in pages: tp.feed(t.read_text(encoding="utf-8")); pages[t.name] = tp
            if frag not in tp.ids: issues.append("目标锚点不存在: %s" % h)
    if issues:
        problems += len(issues)
        print("%s:" % f.name)
        for i in issues: print("   -", i)
print("\n页面数: %d；问题数: %d" % (len(pages), problems))
left = sum(len(re.findall(r"\{\{", f.read_text(encoding="utf-8"))) for f in ROOT.glob("*.html"))
print("残留标记: %d" % left)
