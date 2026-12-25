"use strict";

module.exports = {
  async enabled(ctx) {
    const name = ctx.pluginName;

    const info = await ctx.evaluate((name) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const t = {
        sleep,
        textOfBlock(blockId) {
          return window.orca.state.blocks[blockId]?.text ?? "";
        },
        content(blockId) {
          const c = window.orca.state.blocks[blockId]?.content;
          return c == null ? null : JSON.parse(JSON.stringify(c));
        },
        knoteFragments(blockId) {
          const c = window.orca.state.blocks[blockId]?.content ?? [];
          return c
            .map((f, i) => ({ i, f, fa: f.fa }))
            .filter(({ f, fa }) => {
              const formats = typeof f.f === "string" ? f.f.split("+") : [];
              return formats.includes("knote") && fa && fa.note && typeof fa.note.id === "string";
            });
        },
        contentEl(blockId) {
          const blockEl = document.querySelector(`.orca-block[data-id="${blockId}"]`);
          if (!blockEl) return null;
          return (
            [...blockEl.querySelectorAll(".orca-repr-main-content")].find(
              (el) => el.closest(".orca-block") === blockEl,
            ) ?? null
          );
        },
        focusBlock(blockId) {
          const contentEl = t.contentEl(blockId);
          const editorEl = contentEl?.closest(".orca-block-editor");
          if (editorEl) editorEl.focus();
          else contentEl?.focus?.();
          return document.activeElement?.className ?? null;
        },
        knoteSpans(blockId) {
          return [...document.querySelectorAll(`.orca-block[data-id="${blockId}"] .orca-inline.knote`)];
        },
        selectOffsets(blockId, start, end) {
          const contentEl = t.contentEl(blockId);
          if (!contentEl) return false;
          const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);
          let pos = 0;
          let startNode = null;
          let startOff = 0;
          let endNode = null;
          let endOff = 0;
          let node;
          while ((node = walker.nextNode())) {
            const len = (node.nodeValue ?? "").length;
            if (startNode == null && start >= pos && start < pos + len) {
              startNode = node;
              startOff = start - pos;
            }
            if (end > pos && end <= pos + len) {
              endNode = node;
              endOff = end - pos;
            }
            pos += len;
            if (startNode && endNode) break;
          }
          if (!startNode || !endNode) return false;
          const range = document.createRange();
          range.setStart(startNode, startOff);
          range.setEnd(endNode, endOff);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.dispatchEvent(new Event("selectionchange"));
          return true;
        },
        async openNoteAt(blockId, start, end) {
          t.focusBlock(blockId);
          const selOk = t.selectOffsets(blockId, start, end);
          await sleep(450);
          const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
          if (!btn) return { selOk, btnFound: false, popupOpen: false, editor: false };
          btn.click();
          await sleep(450);
          return {
            selOk,
            btnFound: true,
            popupOpen: !!t.popup(),
            editor: !!t.editor(),
            activeElement: document.activeElement?.className ?? null,
          };
        },
        editor() {
          return document.querySelector(".block-notes-editor");
        },
        focusEditorEnd() {
          const ed = t.editor();
          if (!ed) return null;
          ed.focus();
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(ed);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
          return ed;
        },
        type(text) {
          return document.execCommand("insertText", false, text);
        },
        key(target, key, opts) {
          const el = typeof target === "string" ? document.querySelector(target) : target;
          if (!el) return false;
          const ev = new KeyboardEvent("keydown", Object.assign({ key, bubbles: true, cancelable: true }, opts || {}));
          el.dispatchEvent(ev);
          return ev.defaultPrevented;
        },
        async saveWithEnter() {
          t.key(t.editor(), "Enter");
          await sleep(900);
        },
        hoverKnote(blockId, index, pointOffsetX, pointOffsetY) {
          const spans = t.knoteSpans(blockId);
          const span = spans[index ?? 0];
          if (!span) return null;
          const r = span.getBoundingClientRect();
          const x = r.left + (pointOffsetX ?? r.width / 2);
          const y = r.top + (pointOffsetY ?? r.height / 2);
          span.dispatchEvent(new MouseEvent("mousemove", { clientX: x, clientY: y, bubbles: true }));
          return { x, y, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
        },
        tooltip() {
          return document.querySelector(".block-notes-tooltip");
        },
        popup() {
          return document.querySelector(".block-notes-popup");
        },
      };
      window.__t = t;
      return {
        cmd: !!window.orca.state.commands[`${name}.addNote`],
        hasArgs: window.orca.state.commands[`${name}.addNote`]?.hasArgs === true,
        toolbar: !!window.orca.state.toolbarButtons[`${name}.noteButton`],
        cssRoles: [...document.querySelectorAll("style[data-role], link[data-role]")]
          .map((e) => e.getAttribute("data-role"))
          .filter((r) => r && r.includes(name)),
        layer: !!document.getElementById("block-notes-root"),
        extraLayer: !!document.querySelector(".block-notes-layer"),
      };
    }, name);
    ctx.assert(info.cmd, "启用后注册了 block-notes.addNote 编辑器命令");
    ctx.assert(!info.hasArgs, "命令未设置 hasArgs（用户可自行绑定快捷键）");
    ctx.assert(info.toolbar, "启用后注册了 block-notes.noteButton 工具条按钮");
    ctx.assert(info.cssRoles.includes("block-notes-style"), "启用后注入了 block-notes-style 样式");
    ctx.assert(info.layer, "启用后挂载了 #block-notes-root 图层");
    ctx.assert(!info.extraLayer, "只保留单层容器（无 .block-notes-layer 多余图层）");

    // ---- 准备测试块 ----
    const setup = await ctx.evaluate(async () => {
      const t = window.__t;
      window.__bn = {};
      const blocks = Object.values(window.orca.state.blocks);
      const journal =
        blocks.find((b) =>
          (b.properties ?? []).some((p) => p.name === "_repr" && p.value?.type === "journal"),
        ) ?? blocks[0];
      window.__bn.journal = journal;
      const id = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        journal,
        "lastChild",
        [{ t: "t", v: "Alpha beta gamma delta epsilon." }],
      );
      window.__bn.blockId = id;
      await t.sleep(500);
      return { blockId: id, spanOk: !!t.contentEl(id) };
    });
    ctx.assert(setup.blockId > 0 && setup.spanOk, "在隔离实例里创建了测试文本块");

    // ---- 选中并点击工具条「备注」 ----
    const opened = await ctx.evaluate(async () => {
      const t = window.__t;
      const r = await t.openNoteAt(window.__bn.blockId, 6, 10);
      const popup = t.popup();
      const ed = t.editor();
      return {
        ...r,
        hasQuote: !!popup?.querySelector(".block-notes-popup-quote"),
        focused: document.activeElement === ed,
        buttons: popup ? [...popup.querySelectorAll("button")].map((b) => b.textContent) : [],
        hint: popup?.querySelector(".block-notes-hint")?.textContent ?? null,
      };
    });
    ctx.assert(opened.selOk, "能在测试块中选中 [6,10) 文字");
    ctx.assert(opened.btnFound, "选中文字后编辑工具条出现「备注」按钮（ti-note）");
    ctx.assert(opened.popupOpen && opened.editor, "点击工具条「备注」按钮弹出备注编辑框");
    ctx.assert(!opened.hasQuote, "编辑框不再显示引用原文（quote）区块");
    ctx.assert(opened.focused, "备注编辑框自动获得焦点");
    ctx.assert(!opened.buttons.some((x) => /Delete|删除/i.test(x ?? "")), "新建备注时没有「删除」按钮");
    ctx.assert(
      /@/.test(opened.hint ?? "") && /(paste|粘贴)/i.test(opened.hint ?? ""),
      `提示行包含 @ 与粘贴块插入引用的提示（实际：${opened.hint}）`,
    );

    // ---- Shift+Enter 换行 + Enter 保存 ----
    const saved = await ctx.evaluate(async () => {
      const t = window.__t;
      t.focusEditorEnd();
      t.type("第一行");
      await t.sleep(80);
      const shiftEv = t.key(t.editor(), "Enter", { shiftKey: true });
      await t.sleep(120);
      const stillOpen = !!t.popup();
      t.type("第二行");
      await t.sleep(100);
      const editorText = t.editor()?.textContent ?? null;
      await t.saveWithEnter();
      const blockId = window.__bn.blockId;
      const frags = t.knoteFragments(blockId);
      return {
        shiftPrevented: shiftEv,
        stillOpen,
        editorText,
        popupClosed: !t.popup(),
        content: t.content(blockId),
        frags,
        knoteSpans: t.knoteSpans(blockId).map((s) => ({ cls: s.className, text: s.textContent })),
        notifications: JSON.parse(JSON.stringify(window.orca.state.notifications ?? [])),
      };
    });
    ctx.assert(saved.shiftPrevented === true, "Shift+Enter 被处理为插入换行");
    ctx.assert(saved.stillOpen, "Shift+Enter 后编辑框仍打开");
    ctx.assert(saved.editorText === "第一行\n第二行", `Shift+Enter 插入换行（编辑器内容：${JSON.stringify(saved.editorText)}）`);
    ctx.assert(saved.popupClosed, "Enter 保存后编辑框关闭");
    ctx.assert(
      saved.frags.length === 1 &&
        saved.frags[0].fa.note.segs.length === 1 &&
        saved.frags[0].fa.note.segs[0].t === "t",
      "块内恰好一个 fragment 写入 knote 格式",
    );
    const noteFrag = saved.frags[0] ?? {};
    const noteArgs = noteFrag.fa ?? {};
    const noteId = noteArgs.note?.id;
    const textKey = `$note-${noteId}`;
    ctx.assert(
      noteArgs.note != null &&
        Object.keys(noteArgs.note).sort().join(",") === "id,segs" &&
        typeof noteId === "string" &&
        /^[0-9A-Za-z]{3}$/.test(noteId),
      `fa.note = { id, segs }，id 为 3 字符短 ID（实际：${JSON.stringify(noteArgs.note)}）`,
    );
    ctx.assert(
      noteFrag.fa &&
        !("noteID" in noteFrag.fa) &&
        !("segs" in noteFrag.fa) &&
        Object.keys(noteFrag.fa).sort().join(",") === "note,refs,text",
      `fa 不再保留顶层 noteID/segs，只有 note/refs/text（实际 keys：${JSON.stringify(Object.keys(noteFrag.fa ?? {}))}）`,
    );
    ctx.assert(
      noteArgs.note.segs?.[0]?.v === "第一行\n第二行",
      `fa.note.segs 记录备注文字（含 Shift+Enter 换行，实际：${JSON.stringify(noteArgs.note?.segs)}）`,
    );
    ctx.assert(Array.isArray(noteArgs.refs) && noteArgs.refs.length === 0, "无引用时 fa.refs 为空数组");
    ctx.assert(
      noteArgs.text != null &&
        Object.keys(noteArgs.text).length === 1 &&
        noteArgs.text[textKey] === "第一行\n第二行",
      `fa.text 的 key 为 $note-<id>、value 为 segs 拼接文字（实际：${JSON.stringify(noteArgs.text)}）`,
    );
    ctx.assert(saved.content?.[1]?.v === "beta", "块内容被切分为 Alpha / beta / rest（knote 落在 beta 上）");
    ctx.assert(
      saved.knoteSpans.length === 1 && /(^|\s)knote(\s|$)/.test(saved.knoteSpans[0].cls),
      "DOM 上出现 .orca-inline.knote 高亮元素",
    );
    ctx.assert(
      !saved.knoteSpans[0].cls.includes("noteID-"),
      "fa.note 为对象，高亮元素不再输出 noteID-<id> 类名（改由 DOM 顺序定位）",
    );

    const highlightStyle = await ctx.evaluate(() => {
      const span = document.querySelector(`.orca-block[data-id="${window.__bn.blockId}"] .orca-inline.knote`);
      if (!span) return null;
      const cs = getComputedStyle(span);
      return { bg: cs.backgroundColor, borderBottom: cs.borderBottomWidth };
    });
    ctx.assert(
      highlightStyle && highlightStyle.bg !== "rgba(0, 0, 0, 0)" && parseFloat(highlightStyle.borderBottom) >= 1,
      "knote 格式带高亮样式（背景色 + 下边框）",
    );

    // ---- 悬停浮层：按鼠标位置定位 + 可移入 ----
    const tip = await ctx.evaluate(async () => {
      const t = window.__t;
      const point = t.hoverKnote(window.__bn.blockId, 0, 20, 6);
      await t.sleep(250);
      const el = t.tooltip();
      const cs = el ? getComputedStyle(el) : null;
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        point,
        shown: !!el,
        rect: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        body: el?.querySelector(".block-notes-tooltip-body")?.textContent ?? null,
        hint: el?.querySelector(".block-notes-tooltip-hint")?.textContent ?? null,
        position: cs?.position ?? null,
        borderLeftWidth: cs?.borderLeftWidth ?? null,
      };
    });
    ctx.assert(tip.shown, "hover 有备注的文字出现备注浮层");
    ctx.assert(tip.body === "第一行\n第二行", `浮层显示备注正文（实际：${JSON.stringify(tip.body)}）`);
    ctx.assert(/Click to edit|点击编辑/.test(tip.hint ?? ""), "浮层显示「点击编辑」提示");
    ctx.assert(tip.position === "fixed" && tip.borderLeftWidth === "4px", "浮层使用自定义样式（非默认 Tooltip）");
    const tipWidth = tip.rect ? tip.rect.right - tip.rect.left : 0;
    const expectedTipLeft = Math.min(
      Math.max(8, tip.point.x - 30),
      Math.max(8, tip.viewport.w - 8 - tipWidth),
    );
    ctx.assert(
      !!tip.rect &&
        Math.abs(tip.rect.left - expectedTipLeft) <= 3 &&
        Math.abs(tip.rect.top - (tip.point.y + 16)) <= 3,
      `浮层按 hover 起点鼠标位置定位（鼠标左偏 30px，视口内 clamp；鼠标 ${tip.point.x.toFixed(0)},${tip.point.y.toFixed(0)}，浮层 ${JSON.stringify(tip.rect)}，期望 left≈${expectedTipLeft.toFixed(0)}）`,
    );

    const tipFollow = await ctx.evaluate(async () => {
      const t = window.__t;
      const span = t.knoteSpans(window.__bn.blockId)[0];
      if (!span) return { error: "no span" };
      // 先移开让旧浮层消失，再以 x1 作为新的 hover 起点
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 4, clientY: 4, bubbles: true }));
      await t.sleep(650);
      const r = span.getBoundingClientRect();
      const x1 = r.left + 8;
      const y = r.top + r.height / 2;
      span.dispatchEvent(new MouseEvent("mousemove", { clientX: x1, clientY: y, bubbles: true }));
      await t.sleep(180);
      const rect1 = t.tooltip()?.getBoundingClientRect();
      const x2 = r.left + 180;
      span.dispatchEvent(new MouseEvent("mousemove", { clientX: x2, clientY: y, bubbles: true }));
      await t.sleep(180);
      const rect2 = t.tooltip()?.getBoundingClientRect();
      const width = rect1 ? rect1.width : 0;
      const expectedLeft1 = rect1
        ? Math.min(Math.max(8, x1 - 30), Math.max(8, window.innerWidth - 8 - width))
        : null;
      return {
        x1,
        x2,
        left1: rect1?.left ?? null,
        left2: rect2?.left ?? null,
        delta: rect1 && rect2 ? rect2.left - rect1.left : null,
        expectedLeft1,
      };
    });
    ctx.assert(
      tipFollow.delta != null && Math.abs(tipFollow.delta) <= 1,
      `鼠标在同一备注文字内移动时浮层位置保持固定（Δmouse=${(tipFollow.x2 - tipFollow.x1).toFixed(0)}, Δtooltip=${tipFollow.delta == null ? null : tipFollow.delta.toFixed(0)}）`,
    );
    ctx.assert(
      tipFollow.expectedLeft1 != null && Math.abs(tipFollow.left1 - tipFollow.expectedLeft1) <= 3,
      `浮层横向按初始鼠标点定位（左偏 30px，浮层 left=${tipFollow.left1 == null ? null : tipFollow.left1.toFixed(0)}，期望≈${tipFollow.expectedLeft1 == null ? null : tipFollow.expectedLeft1.toFixed(0)}）`,
    );

    const tipMoveAway = await ctx.evaluate(async () => {
      const t = window.__t;
      const el = document.body;
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 4, clientY: 4, bubbles: true }));
      await t.sleep(60);
      const immediately = !!t.tooltip();
      await t.sleep(600);
      const afterDelay = !!t.tooltip();
      return { immediately, afterDelay };
    });
    ctx.assert(tipMoveAway.immediately, "鼠标离开备注文字后浮层不是立刻消失（留出移入时间）");
    ctx.assert(!tipMoveAway.afterDelay, "鼠标远离后浮层延时关闭");

    // ---- mouseleave / scroll / resize 只在浮层显示期间绑定，隐藏后解绑 ----
    const listeners = await ctx.evaluate(async () => {
      const t = window.__t;
      const span = t.knoteSpans(window.__bn.blockId)[0];
      if (!span) return { error: "no span" };
      const r = span.getBoundingClientRect();
      const hover = () =>
        span.dispatchEvent(
          new MouseEvent("mousemove", {
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
            bubbles: true,
          }),
        );
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: 3, clientY: 3, bubbles: true }));
      await t.sleep(650);
      const hiddenAtStart = !t.tooltip();

      const types = ["mouseleave", "scroll", "resize"];
      const log = [];
      const fnIds = new Map();
      const idOf = (fn) => {
        if (!fnIds.has(fn)) fnIds.set(fn, fnIds.size + 1);
        return fnIds.get(fn);
      };
      const active = new Map();
      const keyOf = (name, type, fn) => `${name}:${type}:${idOf(fn)}`;
      const docAdd = document.addEventListener.bind(document);
      const docRemove = document.removeEventListener.bind(document);
      const winAdd = window.addEventListener.bind(window);
      const winRemove = window.removeEventListener.bind(window);
      document.addEventListener = function (type, fn, opts) {
        if (types.includes(type)) {
          const key = keyOf("document", type, fn);
          active.set(key, { name: "document", type });
          log.push({ op: "add", key, name: "document", type });
        }
        return docAdd(type, fn, opts);
      };
      document.removeEventListener = function (type, fn, opts) {
        if (types.includes(type)) {
          const key = keyOf("document", type, fn);
          active.delete(key);
          log.push({ op: "remove", key, name: "document", type });
        }
        return docRemove(type, fn, opts);
      };
      window.addEventListener = function (type, fn, opts) {
        if (types.includes(type)) {
          const key = keyOf("window", type, fn);
          active.set(key, { name: "window", type });
          log.push({ op: "add", key, name: "window", type });
        }
        return winAdd(type, fn, opts);
      };
      window.removeEventListener = function (type, fn, opts) {
        if (types.includes(type)) {
          const key = keyOf("window", type, fn);
          active.delete(key);
          log.push({ op: "remove", key, name: "window", type });
        }
        return winRemove(type, fn, opts);
      };
      const restore = () => {
        document.addEventListener = docAdd;
        document.removeEventListener = docRemove;
        window.addEventListener = winAdd;
        window.removeEventListener = winRemove;
      };
      try {
        // 1) hover 显示浮层 → 绑定 3 个监听
        const s1 = log.length;
        hover();
        await t.sleep(260);
        const shown1 = !!t.tooltip();
        const adds1 = log.slice(s1).filter((x) => x.op === "add").map((x) => `${x.name}:${x.type}`);
        const activeAfterShow = active.size;

        // 2) 浮层显示时 scroll → 立即隐藏并解绑
        const s2 = log.length;
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
        await t.sleep(80);
        const hiddenAfterScroll = !t.tooltip();
        const removesAfterScroll = log.slice(s2).filter((x) => x.op === "remove").length;
        const activeAfterScroll = active.size;

        // 3) 隐藏期间 scroll / resize / mouseleave 不应再有绑定/解绑动作
        const s3 = log.length;
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
        window.dispatchEvent(new Event("resize"));
        document.dispatchEvent(new MouseEvent("mouseleave"));
        await t.sleep(80);
        const idleOps = log.slice(s3).length;

        // 4) 重新 hover → window resize 隐藏并解绑
        const s4 = log.length;
        hover();
        await t.sleep(260);
        const adds2 = log.slice(s4).filter((x) => x.op === "add").length;
        window.dispatchEvent(new Event("resize"));
        await t.sleep(80);
        const hiddenAfterResize = !t.tooltip();
        const activeAfterResize = active.size;

        // 5) 重新 hover → document mouseleave 隐藏并解绑
        const s5 = log.length;
        hover();
        await t.sleep(260);
        const adds3 = log.slice(s5).filter((x) => x.op === "add").length;
        document.dispatchEvent(new MouseEvent("mouseleave"));
        await t.sleep(80);
        const hiddenAfterLeave = !t.tooltip();
        const activeAfterLeave = active.size;

        // 6) 打开编辑弹窗后（浮层隐藏）不保留这 3 个监听；滚动/尺寸变化不关闭弹窗（保持原行为）
        hover();
        await t.sleep(260);
        t.tooltip()?.click();
        await t.sleep(450);
        const popupOpen = !!t.popup();
        const activeWithPopup = active.size;
        const s6 = log.length;
        document.dispatchEvent(new Event("scroll", { bubbles: true }));
        window.dispatchEvent(new Event("resize"));
        await t.sleep(100);
        const popupStillOpen = !!t.popup();
        const opsDuringPopup = log.slice(s6).length;
        t.key(t.editor(), "Escape");
        await t.sleep(400);
        const popupClosed = !t.popup();
        const activeFinal = active.size;

        return {
          hiddenAtStart,
          shown1,
          adds1,
          activeAfterShow,
          hiddenAfterScroll,
          removesAfterScroll,
          activeAfterScroll,
          idleOps,
          adds2,
          hiddenAfterResize,
          activeAfterResize,
          adds3,
          hiddenAfterLeave,
          activeAfterLeave,
          popupOpen,
          activeWithPopup,
          popupStillOpen,
          opsDuringPopup,
          popupClosed,
          activeFinal,
        };
      } finally {
        restore();
      }
    });
    ctx.assert(listeners.hiddenAtStart === true, "监听测试前浮层处于隐藏状态");
    ctx.assert(
      listeners.adds1?.length === 3 &&
        ["document:mouseleave", "document:scroll", "window:resize"].every((x) => listeners.adds1.includes(x)),
      `浮层显示时才绑定 mouseleave/scroll/resize（实际：${JSON.stringify(listeners.adds1)}）`,
    );
    ctx.assert(listeners.activeAfterShow === 3, "浮层显示期间 3 个 dismiss 监听处于绑定状态");
    ctx.assert(
      listeners.hiddenAfterScroll === true && listeners.removesAfterScroll === 3 && listeners.activeAfterScroll === 0,
      `浮层显示时 scroll 会隐藏浮层并解绑 3 个监听（removes=${listeners.removesAfterScroll}, active=${listeners.activeAfterScroll}）`,
    );
    ctx.assert(listeners.idleOps === 0, "浮层隐藏期间 scroll/resize/mouseleave 不再触发任何监听绑定/解绑");
    ctx.assert(
      listeners.adds2 === 3 && listeners.hiddenAfterResize === true && listeners.activeAfterResize === 0,
      "重新显示浮层才再次绑定；resize 隐藏浮层并解绑",
    );
    ctx.assert(
      listeners.adds3 === 3 && listeners.hiddenAfterLeave === true && listeners.activeAfterLeave === 0,
      "再次显示浮层才再次绑定；mouseleave 隐藏浮层并解绑",
    );
    ctx.assert(
      listeners.popupOpen === true && listeners.activeWithPopup === 0,
      "打开编辑弹窗（浮层隐藏）后不保留 mouseleave/scroll/resize 监听",
    );
    ctx.assert(
      listeners.popupStillOpen === true && listeners.opsDuringPopup === 0 && listeners.popupClosed === true,
      "编辑弹窗打开期间 scroll/resize 不触发插件监听，弹窗行为不变",
    );
    ctx.assert(listeners.activeFinal === 0, "编辑弹窗关闭后仍无残留 dismiss 监听");

    const tipEnter = await ctx.evaluate(async () => {
      const t = window.__t;
      t.hoverKnote(window.__bn.blockId, 0, 20, 6);
      await t.sleep(250);
      const tipEl = t.tooltip();
      if (!tipEl) return { error: "no tooltip" };
      const r = tipEl.getBoundingClientRect();
      const mx = r.left + r.width / 2;
      const my = r.top + r.height / 2;
      tipEl.dispatchEvent(new MouseEvent("mousemove", { clientX: mx, clientY: my, bubbles: true }));
      await t.sleep(700);
      const stillShown = !!t.tooltip();
      const el = t.tooltip();
      const cs = el ? getComputedStyle(el) : null;
      return {
        stillShown,
        body: el?.querySelector(".block-notes-tooltip-body")?.textContent ?? null,
        hint: el?.querySelector(".block-notes-tooltip-hint")?.textContent ?? null,
      };
    });
    ctx.assert(tipEnter.stillShown, "鼠标移入备注浮层后浮层保持显示（可点击编辑）");

    // ---- 点击浮层再次编辑 ----
    const editOpen = await ctx.evaluate(async () => {
      const t = window.__t;
      const el = t.tooltip();
      if (!el) return { error: "no tooltip" };
      const tipRect = el.getBoundingClientRect();
      el.click();
      await t.sleep(450);
      const ed = t.editor();
      const popup = t.popup();
      const popRect = popup?.getBoundingClientRect();
      return {
        popupOpen: !!popup,
        value: ed?.textContent ?? null,
        focused: document.activeElement === ed,
        hasDelete: !!popup?.querySelector(".block-notes-btn-danger"),
        tooltipGone: !t.tooltip(),
        hasQuote: !!popup?.querySelector(".block-notes-popup-quote"),
        tipPos: { left: tipRect.left, top: tipRect.top },
        popPos: popRect ? { left: popRect.left, top: popRect.top } : null,
      };
    });
    ctx.assert(editOpen.popupOpen, "点击备注浮层打开编辑框");
    ctx.assert(editOpen.value === "第一行\n第二行", `编辑框预填原备注内容（实际：${JSON.stringify(editOpen.value)}）`);
    ctx.assert(editOpen.focused, "编辑框获得焦点");
    ctx.assert(editOpen.hasDelete, "编辑时显示「删除」按钮");
    ctx.assert(editOpen.tooltipGone, "打开编辑框后浮层隐藏");
    ctx.assert(!editOpen.hasQuote, "编辑框不显示 quote 区块");
    ctx.assert(
      editOpen.popPos &&
        Math.abs(editOpen.popPos.left - editOpen.tipPos.left) <= 2 &&
        Math.abs(editOpen.popPos.top - editOpen.tipPos.top) <= 2,
      `编辑弹框位置与 hover 浮层一致（浮层 ${JSON.stringify(editOpen.tipPos)}，弹框 ${JSON.stringify(editOpen.popPos)}）`,
    );

    const edited = await ctx.evaluate(async () => {
      const t = window.__t;
      const before = t.knoteFragments(window.__bn.blockId)[0];
      t.focusEditorEnd();
      t.type(" 更新");
      await t.sleep(100);
      await t.saveWithEnter();
      const frags = t.knoteFragments(window.__bn.blockId);
      return {
        beforeId: before?.fa?.note?.id ?? null,
        frags,
        popupClosed: !t.popup(),
      };
    });
    ctx.assert(edited.popupClosed, "编辑后 Enter 保存并关闭");
    ctx.assert(
      edited.frags.length === 1 &&
        edited.frags[0].fa.note.id === edited.beforeId &&
        edited.frags[0].fa.note.segs?.[0]?.v === "第一行\n第二行 更新",
      "编辑保存后同一 fragment 的 fa.note 更新且 note.id 不变",
    );
    ctx.assert(
      edited.frags[0].fa.text?.[`$note-${edited.beforeId}`] === "第一行\n第二行 更新" &&
        Object.keys(edited.frags[0].fa.text ?? {}).length === 1,
      `编辑后备注 fa.text 同步更新（实际：${JSON.stringify(edited.frags[0].fa.text)}）`,
    );

    // ---- 同块第二条备注 + 删除 + 撤销 ----
    const second = await ctx.evaluate(async () => {
      const t = window.__t;
      const blockId = window.__bn.blockId;
      const r = await t.openNoteAt(blockId, 17, 22);
      if (!r.popupOpen) return { error: "no popup", r };
      t.focusEditorEnd();
      t.type("第二条备注");
      await t.sleep(80);
      await t.saveWithEnter();
      const frags = t.knoteFragments(blockId);
      return {
        noteIDs: frags.map((x) => x.fa.note.id),
        segs: frags.map((x) => x.fa.note.segs),
        texts: frags.map((x) => x.fa.text),
        popupClosed: !t.popup(),
      };
    });
    ctx.assert(second.noteIDs?.length === 2, `同一块内可有多段文字分别备注（knote fragments=${second.noteIDs?.length}）`);
    ctx.assert(
      second.noteIDs?.[0] !== second.noteIDs?.[1] && second.segs?.[1]?.[0]?.v === "第二条备注",
      "第二条备注有独立 note.id 与自己的 fa.note.segs",
    );
    ctx.assert(
      second.texts?.[1]?.[`$note-${second.noteIDs?.[1]}`] === "第二条备注" &&
        second.texts?.[0]?.[`$note-${second.noteIDs?.[0]}`] === "第一行\n第二行 更新",
      "同一块多条备注各自的 fa.text 只含自己的 key 与拼接文字",
    );

    const tip2 = await ctx.evaluate(async () => {
      const t = window.__t;
      const spans = t.knoteSpans(window.__bn.blockId);
      const found = [];
      for (const span of spans) {
        const r = span.getBoundingClientRect();
        span.dispatchEvent(
          new MouseEvent("mousemove", {
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
            bubbles: true,
          }),
        );
        await t.sleep(200);
        found.push(t.tooltip()?.querySelector(".block-notes-tooltip-body")?.textContent ?? null);
      }
      return { found, count: spans.length };
    });
    ctx.assert(tip2.count >= 2, "两段备注各自渲染 .knote 高亮");
    ctx.assert(
      tip2.found.includes("第二条备注") && tip2.found.some((x) => x === "第一行\n第二行 更新"),
      `hover 不同高亮分别显示各自备注（实际：${JSON.stringify(tip2.found)}）`,
    );

    const del = await ctx.evaluate(async () => {
      const t = window.__t;
      const blockId = window.__bn.blockId;
      const spans = t.knoteSpans(blockId);
      let targetSpan = null;
      for (const span of spans) {
        const r = span.getBoundingClientRect();
        span.dispatchEvent(
          new MouseEvent("mousemove", {
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
            bubbles: true,
          }),
        );
        await t.sleep(200);
        if ((t.tooltip()?.querySelector(".block-notes-tooltip-body")?.textContent ?? null) === "第二条备注") {
          targetSpan = span;
          break;
        }
      }
      if (!targetSpan) return { error: "no tooltip for second note" };
      t.tooltip().click();
      await t.sleep(400);
      const delBtn = t.popup()?.querySelector(".block-notes-btn-danger");
      if (!delBtn) return { error: "no delete button" };
      delBtn.click();
      await t.sleep(800);
      const afterDelete = t.knoteFragments(blockId).map((x) => ({ f: x.f, segs: x.fa.note.segs, text: x.fa.text }));
      const contentAfter = t.content(blockId);
      return {
        afterDelete,
        contentAfter,
        popupClosed: !t.popup(),
        spansAfter: t.knoteSpans(blockId).length,
      };
    });
    ctx.assert(del.popupClosed, "删除按钮执行后编辑框关闭");
    ctx.assert(del.afterDelete?.length === 1, "删除后只剩第一条备注（knote fragment 减少为 1）");
    ctx.assert(
      del.afterDelete?.[0]?.segs?.[0]?.v === "第一行\n第二行 更新",
      "删除第二条备注不影响第一条",
    );
    ctx.assert(
      del.afterDelete?.[0]?.text &&
        Object.keys(del.afterDelete[0].text).length === 1 &&
        Object.values(del.afterDelete[0].text)[0] === "第一行\n第二行 更新",
      `删除另一条备注后剩余备注的 fa.text 保留且只含自己的 key（实际：${JSON.stringify(del.afterDelete?.[0]?.text)}）`,
    );
    ctx.assert(
      (del.contentAfter ?? []).every((f) => {
        const formats = typeof f.f === "string" ? f.f.split("+") : [];
        if (formats.includes("knote")) return f.fa?.note?.segs?.[0]?.v === "第一行\n第二行 更新";
        return (
          !f.fa ||
          (f.fa.note == null &&
            f.fa.noteID == null &&
            f.fa.segs == null &&
            f.fa.refs == null &&
            f.fa.text == null)
        );
      }),
      "删除备注时清理了对应 fragment 的 knote 格式与 fa 数据（fa.note/refs/text 均无残留）",
    );
    ctx.assert(del.spansAfter === 1, "删除后备注高亮数量与剩余备注一致");

    const undoDelete = await ctx.evaluate(async () => {
      const t = window.__t;
      await window.orca.commands.invokeCommand("core.editor.undo");
      await t.sleep(900);
      const restored = t.knoteFragments(window.__bn.blockId).map((x) => x.fa.note.segs?.[0]?.v);
      const spans = t.knoteSpans(window.__bn.blockId).length;
      return { restored, spans };
    });
    ctx.assert(
      undoDelete.restored?.includes("第二条备注"),
      `撤销可恢复被删除的备注（实际：${JSON.stringify(undoDelete.restored)}）`,
    );
    ctx.assert(undoDelete.spans >= 2, "撤销后高亮恢复为 2 处");

    // ---- 跨多个 fragments 的备注：编辑同步 ----
    const multi = await ctx.evaluate(async () => {
      const t = window.__t;
      const refBlock = window.orca.state.blocks[window.__bn.blockId];
      const id = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Prefix " }, { t: "t", v: "bold", f: "b" }, { t: "t", v: " suffix tail." }],
      );
      await t.sleep(500);
      window.__bn.block2 = id;
      const r = await t.openNoteAt(id, 3, 15);
      if (!r.popupOpen) return { error: "no popup", r };
      t.focusEditorEnd();
      t.type("跨片段备注");
      await t.sleep(80);
      await t.saveWithEnter();
      const frags = t.knoteFragments(id);
      return {
        frags: frags.map((x) => ({ i: x.i, f: x.f, segs: x.fa.note.segs, noteID: x.fa.note.id, text: x.fa.text })),
        spans: t.knoteSpans(id).length,
      };
    });
    ctx.assert(multi.frags?.length >= 2, `跨片段备注写入多个连续 fragments（实际 ${multi.frags?.length} 个）`);
    ctx.assert(
      multi.frags.every((x) => x.noteID === multi.frags[0].noteID),
      "属于同一备注的多个 fragments 共享同一个 noteID",
    );
    ctx.assert(multi.frags.every((x) => x.segs?.[0]?.v === "跨片段备注"), "多个 fragments 的 segs 一致");
    ctx.assert(
      multi.frags.every(
        (x) =>
          x.text &&
          Object.keys(x.text).length === 1 &&
          x.text[`$note-${x.noteID}`] === "跨片段备注",
      ),
      `跨片段备注的每个 fragment 的 fa.text 一致（实际：${JSON.stringify(multi.frags.map((x) => x.text))}）`,
    );
    ctx.assert(multi.spans >= 2, "跨片段备注在 DOM 上渲染多个 .knote 高亮");

    const multiEdit = await ctx.evaluate(async () => {
      const t = window.__t;
      const id = window.__bn.block2;
      const spans = t.knoteSpans(id);
      const last = spans[spans.length - 1];
      const r = last.getBoundingClientRect();
      last.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
        }),
      );
      await t.sleep(250);
      const tipBody = t.tooltip()?.querySelector(".block-notes-tooltip-body")?.textContent ?? null;
      t.tooltip()?.click();
      await t.sleep(450);
      const prefilled = t.editor()?.textContent ?? null;
      t.focusEditorEnd();
      t.type("改");
      await t.sleep(80);
      await t.saveWithEnter();
      const frags = t.knoteFragments(id);
      return {
        tipBody,
        prefilled,
        frags: frags.map((x) => ({ i: x.i, segs: x.fa.note.segs, noteID: x.fa.note.id, text: x.fa.text })),
        spans: t.knoteSpans(id).length,
      };
    });
    ctx.assert(multiEdit.tipBody === "跨片段备注", "hover 多片段备注的任一高亮都显示同一备注");
    ctx.assert(multiEdit.prefilled === "跨片段备注", "编辑框预填多片段备注内容");
    ctx.assert(
      multiEdit.frags.length >= 2 &&
        multiEdit.frags.every((x) => x.segs?.[0]?.v === "跨片段备注改"),
      "编辑备注时多个 fragments 的 fa 同步更新",
    );
    ctx.assert(
      multiEdit.frags.every(
        (x) =>
          x.text &&
          Object.keys(x.text).length === 1 &&
          x.text[`$note-${x.noteID}`] === "跨片段备注改",
      ),
      "编辑后多个 fragments 的 fa.text 同步更新",
    );

    // ---- 取消编辑不修改数据 ----
    const cancel = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.blockId;
      const beforeContent = JSON.stringify(t.content(hostId));
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(400);
      if (!t.editor()) return { error: "no editor" };
      t.focusEditorEnd();
      t.type("临时输入");
      await t.sleep(80);
      t.key(t.editor(), "Escape");
      await t.sleep(500);
      return {
        popupClosed: !t.popup(),
        unchanged: JSON.stringify(t.content(hostId)) === beforeContent,
      };
    });
    ctx.assert(cancel.popupClosed, "Esc 取消后编辑框关闭");
    ctx.assert(cancel.unchanged, "取消编辑不写入任何备注数据");

    // ---- 选中文字已含备注时拒绝新增 ----
    const overlap = await ctx.evaluate(async () => {
      const t = window.__t;
      const blockId = window.__bn.blockId;
      const before = JSON.parse(JSON.stringify(window.orca.state.notifications ?? [])).length;
      const r = await t.openNoteAt(blockId, 6, 8);
      const notifications = JSON.parse(JSON.stringify(window.orca.state.notifications ?? [])).slice(before);
      if (t.popup()) t.key(t.editor(), "Escape");
      await t.sleep(300);
      return { popup: r.popupOpen, notifications };
    });
    ctx.assert(!overlap.popup, "选中已包含备注的文字时不打开编辑框");
    ctx.assert(
      overlap.notifications.some((n) => n.type === "warn" && /备注|note/i.test(n.message ?? "")),
      "选中已包含备注的文字时给出 warn 提示",
    );

    // ---- 清空内容保存等于删除备注 ----
    const clearDelete = await ctx.evaluate(async () => {
      const t = window.__t;
      const block2 = window.__bn.block2;
      const spans = t.knoteSpans(block2);
      if (!spans.length) return { error: "no knote span in block2" };
      const r = spans[0].getBoundingClientRect();
      spans[0].dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
        }),
      );
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(400);
      const ed = t.editor();
      if (!ed) return { error: "no editor" };
      ed.textContent = "";
      ed.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await t.sleep(80);
      await t.saveWithEnter();
      return {
        frags: t.knoteFragments(block2).length,
        spans: t.knoteSpans(block2).length,
        popupClosed: !t.popup(),
        content: t.content(block2),
      };
    });
    ctx.assert(clearDelete.popupClosed, "清空内容保存后编辑框关闭");
    ctx.assert(clearDelete.frags === 0 && clearDelete.spans === 0, "清空内容保存等于删除该条备注");
    ctx.assert(
      (clearDelete.content ?? []).every((f) => {
        const formats = typeof f.f === "string" ? f.f.split("+") : [];
        return !formats.includes("knote") && f.fa?.note == null && f.fa?.text == null;
      }),
      "清空删除后备注 fragment 格式已清理",
    );

    // ---- @ 插入引用 + chip ----
    const targetSetup = await ctx.evaluate(async () => {
      const t = window.__t;
      const refBlock = window.orca.state.blocks[window.__bn.block2];
      const targetId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Target block zebra" }],
      );
      const taggedTargetId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Tagged target #todo" }],
      );
      const hostId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Host sentence for reference note." }],
      );
      await t.sleep(600);
      window.__bn.targetId = targetId;
      window.__bn.taggedTargetId = taggedTargetId;
      window.__bn.hostId = hostId;
      return { targetId, taggedTargetId, hostId, targetText: t.textOfBlock(targetId) };
    });
    ctx.assert(
      targetSetup.targetId > 0 && targetSetup.hostId > 0 && targetSetup.targetText.includes("zebra"),
      "创建了被引用块与宿主块",
    );

    const mention = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      const r = await t.openNoteAt(hostId, 5, 13);
      if (!r.popupOpen) return { error: "no popup", r };
      t.focusEditorEnd();
      t.type("see ");
      await t.sleep(80);
      t.type("@");
      await t.sleep(250);
      const emptyMention = !!document.querySelector(".block-notes-mention");
      const hint = document.querySelector(".block-notes-mention-empty")?.textContent ?? null;
      t.type("zebra");
      await t.sleep(900);
      const items = [...document.querySelectorAll(".block-notes-mention-item")].map((el) => ({
        text: el.textContent,
        title: el.getAttribute("title"),
      }));
      const first = document.querySelector(".block-notes-mention-item");
      if (!first) return { emptyMention, hint, items, error: "no mention item" };
      first.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
      await t.sleep(300);
      const ed = t.editor();
      const chips = [...(ed?.querySelectorAll(".block-notes-chip") ?? [])].map((c) => ({
        text: c.textContent,
        target: c.dataset.targetId,
        def: c.dataset.default,
      }));
      const plain = ed?.textContent ?? null;
      return {
        emptyMention,
        hint,
        items,
        chips,
        plain,
        mentionClosed: !document.querySelector(".block-notes-mention"),
        titles: document.querySelectorAll("#block-notes-root [title]").length,
      };
    });
    ctx.assert(mention.emptyMention, "输入 @ 开启引用查找（出现查找浮层）");
    ctx.assert(mention.hint != null, `空查询时显示提示（实际：${mention.hint}）`);
    ctx.assert(
      mention.items?.length > 0 && mention.items.some((x) => (x.text ?? "").includes("zebra")),
      `输入关键词后列出匹配块（实际：${JSON.stringify(mention.items)}）`,
    );
    ctx.assert(
      mention.items?.every((x) => !/\s$/.test(x.text ?? "")),
      "候选项文字去掉尾部空白/换行",
    );
    ctx.assert(
      mention.chips?.length === 1 && String(mention.chips[0].target) === String(targetSetup.targetId),
      `选中候选项后插入引用 chip（实际：${JSON.stringify(mention.chips)}）`,
    );
    ctx.assert(
      mention.chips?.[0]?.text?.includes("Target block zebra"),
      `chip 默认显示被引用块的文字（实际：${mention.chips?.[0]?.text}）`,
    );
    ctx.assert(mention.mentionClosed, "插入 chip 后查找浮层关闭");
    ctx.assert(mention.titles === 0, "查找候选项不带 title 属性（无原生 tooltip）");

    const mentionSaved = await ctx.evaluate(async () => {
      const t = window.__t;
      await t.saveWithEnter();
      const hostId = window.__bn.hostId;
      const frags = t.knoteFragments(hostId);
      const fa = frags[0]?.fa ?? {};
      const block = window.orca.state.blocks[hostId];
      const refs = (block?.refs ?? []).map((r) => ({ id: r.id, to: r.to, type: r.type }));
      const target = window.orca.state.blocks[window.__bn.targetId];
      const backRefs = (target?.backRefs ?? []).map((r) => ({ id: r.id, from: r.from }));
      return {
        frags: frags.length,
        noteID: fa.note?.id ?? null,
        noteKeys: fa.note ? Object.keys(fa.note).sort().join(",") : null,
        segs: fa.note?.segs,
        refs: fa.refs,
        text: fa.text,
        faKeys: Object.keys(fa).sort().join(","),
        blockRefs: refs,
        backRefs,
      };
    });
    ctx.assert(mentionSaved.frags === 1, "带引用的备注写入 knote 格式");
    ctx.assert(
      mentionSaved.noteKeys === "id,segs" && mentionSaved.faKeys === "note,refs,text",
      `带引用备注的 fa 结构为 { note:{id,segs}, refs, text }（实际：${mentionSaved.faKeys}）`,
    );
    const savedSegs = mentionSaved.segs ?? [];
    const refSeg = savedSegs.find((s) => s.t === "r");
    ctx.assert(!!refSeg && typeof refSeg.v === "number", `segs 含引用段 { t: "r", v: refId }（实际：${JSON.stringify(savedSegs)}）`);
    ctx.assert(
      savedSegs[0]?.t === "t" && savedSegs[0]?.v === "see ",
      `引用前的文字段保留（实际：${JSON.stringify(savedSegs[0])}）`,
    );
    ctx.assert(
      Array.isArray(mentionSaved.refs) &&
        mentionSaved.refs.length === 1 &&
        mentionSaved.refs[0] === refSeg?.v,
      "fa.refs 与 segs 中引用 ID 同步",
    );
    const matchedRef = (mentionSaved.blockRefs ?? []).find((r) => r.id === refSeg?.v);
    ctx.assert(
      !!matchedRef && matchedRef.to === targetSetup.targetId && matchedRef.type === 1,
      `宿主块存在指向被引用块的 inline ref（实际：${JSON.stringify(mentionSaved.blockRefs)}）`,
    );
    ctx.assert(
      (mentionSaved.backRefs ?? []).some((r) => r.id === refSeg?.v && r.from === targetSetup.hostId),
      "被引用块 backRefs 记录该引用",
    );
    ctx.assert(
      mentionSaved.text &&
        Object.keys(mentionSaved.text).length === 1 &&
        mentionSaved.text[`$note-${mentionSaved.noteID}`] === "see Target block zebra",
      `fa.text 拼接引用段为 chip 文字（实际：${JSON.stringify(mentionSaved.text)}）`,
    );

    // ---- chip 展示（位置/样式）与跳转（非编辑态） ----
    const chipTip = await ctx.evaluate(async () => {
      const t = window.__t;
      t.hoverKnote(window.__bn.hostId, 0);
      await t.sleep(250);
      const tip = t.tooltip();
      const body = tip?.querySelector(".block-notes-tooltip-body");
      const chip = body?.querySelector(".block-notes-chip");
      const cs = chip ? getComputedStyle(chip) : null;
      const rgb = cs?.color?.match(/\d+/g)?.map(Number) ?? [];
      return {
        tipShown: !!tip,
        titles: document.querySelectorAll("#block-notes-root [title]").length,
        text: body?.textContent ?? null,
        chipText: chip?.textContent ?? null,
        chipExists: !!chip,
        display: cs?.display ?? null,
        color: cs?.color ?? null,
        rgb,
        borderTopWidth: cs?.borderTopWidth ?? null,
        borderLeftWidth: cs?.borderLeftWidth ?? null,
        textDecorationLine: cs?.textDecorationLine ?? null,
        verticalAlign: cs?.verticalAlign ?? null,
      };
    });
    ctx.assert(chipTip.tipShown, "带引用的备注 hover 显示浮层");
    ctx.assert(chipTip.text === "see Target block zebra", `浮层正文由文字段与 chip 组成（实际：${JSON.stringify(chipTip.text)}）`);
    ctx.assert(chipTip.chipExists, "浮层中引用渲染为 chip");
    ctx.assert(chipTip.titles === 0, "浮层与 chip 不带 title 属性");
    ctx.assert(chipTip.display === "inline", "chip 以 inline 渲染（与文字 baseline 对齐）");
    ctx.assert(
      chipTip.rgb.length === 3 &&
        chipTip.rgb[0] > chipTip.rgb[1] &&
        chipTip.rgb[1] > chipTip.rgb[2] &&
        chipTip.rgb[2] < 90 &&
        chipTip.rgb[0] > 150 &&
        !chipTip.color.includes("var("),
      `chip 文字为固定橙色系（非主题色，浅色 #c07a00 / 深色 #e5a94a；实际 color=${chipTip.color}）`,
    );
    ctx.assert(
      chipTip.borderTopWidth === "0px" && chipTip.borderLeftWidth === "0px",
      "chip 无边框",
    );
    ctx.assert(
      (chipTip.textDecorationLine ?? "").includes("underline"),
      "chip 带下划线",
    );

    const chipJump = await ctx.evaluate(async () => {
      const t = window.__t;
      const calls = [];
      const nav = window.orca.nav;
      const origGoTo = nav.goTo;
      const origOpen = nav.openInLastPanel;
      nav.goTo = function (...args) {
        calls.push({ fn: "goTo", args: JSON.parse(JSON.stringify(args)) });
      };
      nav.openInLastPanel = function (...args) {
        calls.push({ fn: "openInLastPanel", args: JSON.parse(JSON.stringify(args)) });
      };
      const chip = t.tooltip()?.querySelector(".block-notes-chip");
      if (!chip) {
        nav.goTo = origGoTo;
        nav.openInLastPanel = origOpen;
        return { calls, error: "no chip in tooltip" };
      }
      chip.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await t.sleep(200);
      t.hoverKnote(window.__bn.hostId, 0);
      await t.sleep(200);
      const chip2 = t.tooltip()?.querySelector(".block-notes-chip");
      chip2?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
      await t.sleep(200);
      nav.goTo = origGoTo;
      nav.openInLastPanel = origOpen;
      return { calls, navTarget: window.__bn.targetId };
    });
    const clickCall = (chipJump.calls ?? []).find((c) => c.fn === "goTo");
    const asideCall = (chipJump.calls ?? []).find((c) => c.fn === "openInLastPanel");
    ctx.assert(
      !!clickCall && clickCall.args[0] === "block" && clickCall.args[1]?.blockId === targetSetup.targetId,
      `非编辑态点击 chip 跳转到被引用块（实际：${JSON.stringify(chipJump.calls)}）`,
    );
    ctx.assert(
      !!asideCall && asideCall.args[0] === "block" && asideCall.args[1]?.blockId === targetSetup.targetId,
      "Shift 点击 chip 在侧边面板打开被引用块",
    );

    // ---- 编辑态 hover chip 修改显示文字（不自动 focus、延时消失、可移入点击） ----
    const chipEdit = await ctx.evaluate(async () => {
      const t = window.__t;
      t.hoverKnote(window.__bn.hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(450);
      const ed = t.editor();
      const chip = ed?.querySelector(".block-notes-chip");
      if (!chip) return { error: "no chip in editor" };
      const hoverChip = () => {
        const r = chip.getBoundingClientRect();
        chip.dispatchEvent(
          new MouseEvent("mousemove", {
            clientX: r.left + r.width / 2,
            clientY: r.top + r.height / 2,
            bubbles: true,
          }),
        );
      };
      hoverChip();
      await t.sleep(400);
      const box = document.querySelector(".block-notes-chip-edit");
      const icon = box?.querySelector("i");
      const input = box?.querySelector("input");
      if (!input) return { error: "no chip edit box", boxHtml: box?.outerHTML ?? null };
      const autoFocused = document.activeElement === input;

      // 鼠标离开 chip（移到编辑器空白处）→ 框先保留、延时后消失
      ed.dispatchEvent(new MouseEvent("mousemove", { clientX: 2, clientY: 2, bubbles: true }));
      await t.sleep(80);
      const boxKeptAfterLeave = !!document.querySelector(".block-notes-chip-edit");
      await t.sleep(600);
      const boxGoneAfterDelay = !document.querySelector(".block-notes-chip-edit");

      // 再次 hover，移入编辑框 → 框保持，再点击输入框修改
      hoverChip();
      await t.sleep(400);
      const box2 = document.querySelector(".block-notes-chip-edit");
      if (!box2) return { autoFocused, boxKeptAfterLeave, boxGoneAfterDelay, error: "no box second time" };
      const r2 = box2.getBoundingClientRect();
      box2.dispatchEvent(
        new MouseEvent("mouseover", {
          clientX: r2.left + r2.width / 2,
          clientY: r2.top + r2.height / 2,
          bubbles: true,
        }),
      );
      box2.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: r2.left + r2.width / 2,
          clientY: r2.top + r2.height / 2,
          bubbles: true,
        }),
      );
      await t.sleep(500);
      const boxKeptWhenHovered = !!document.querySelector(".block-notes-chip-edit");
      const input2 = document.querySelector(".block-notes-chip-edit input");
      const before = input2?.value ?? null;
      input2?.focus();
      const focusedAfterClick = document.activeElement === input2;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input2, "自定义显示");
      input2.dispatchEvent(new Event("input", { bubbles: true }));
      await t.sleep(80);
      input2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await t.sleep(300);
      return {
        titlesInBox: document.querySelectorAll("#block-notes-root [title]").length,
        autoFocused,
        boxKeptAfterLeave,
        boxGoneAfterDelay,
        boxKeptWhenHovered,
        iconClass: icon?.className ?? null,
        before,
        focusedAfterClick,
        chipText: ed.querySelector(".block-notes-chip")?.textContent ?? null,
        boxClosed: !document.querySelector(".block-notes-chip-edit"),
      };
    });
    ctx.assert(chipEdit.titlesInBox === 0, "chip 显示文字编辑框不带 title 属性");
    ctx.assert(chipEdit.boxKeptAfterLeave === true, "鼠标离开 chip 后编辑框不是立刻消失");
    ctx.assert(chipEdit.boxGoneAfterDelay === true, "鼠标离开 chip 一段时间后编辑框消失");
    ctx.assert(chipEdit.boxKeptWhenHovered === true, "鼠标可移入 chip 编辑框（移入后保持显示）");
    ctx.assert(chipEdit.autoFocused === false, "chip 显示文字编辑框默认不获得焦点");
    ctx.assert(
      (chipEdit.iconClass ?? "").includes("ti-forms"),
      `显示文字编辑框带 ti ti-forms 前置图标（实际：${chipEdit.iconClass}）`,
    );
    ctx.assert(chipEdit.before === "Target block zebra", "显示文字编辑框预填当前 chip 文字");
    ctx.assert(chipEdit.focusedAfterClick === true, "点击输入框后获得焦点");
    ctx.assert(chipEdit.chipText === "自定义显示", "修改后 chip 显示文字更新");
    ctx.assert(chipEdit.boxClosed === true, "提交后编辑框关闭");

    const chipEditSaved = await ctx.evaluate(async () => {
      const t = window.__t;
      t.editor()?.focus();
      await t.saveWithEnter();
      const hostId = window.__bn.hostId;
      const frag = t.knoteFragments(hostId)[0];
      const segs = frag?.fa?.note?.segs ?? [];
      const refSegs = segs.filter((s) => s.t === "r");
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      const chip = t.tooltip()?.querySelector(".block-notes-chip");
      const chipText = chip?.textContent ?? null;
      const calls = [];
      const nav = window.orca.nav;
      const origGoTo = nav.goTo;
      nav.goTo = function (...args) {
        calls.push(JSON.parse(JSON.stringify(args)));
      };
      chip?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      await t.sleep(150);
      nav.goTo = origGoTo;
      return { refSegs, chipText, calls };
    });
    ctx.assert(
      chipEditSaved.refSegs?.length === 1 && chipEditSaved.refSegs[0].a === "自定义显示" && typeof chipEditSaved.refSegs[0].v === "number",
      `chip 显示文字保存在引用 segment 的 a 字段（实际：${JSON.stringify(chipEditSaved.refSegs)}）`,
    );
    ctx.assert(chipEditSaved.chipText === "自定义显示", "重新打开浮层后 chip 显示自定义文字");
    ctx.assert(
      chipEditSaved.calls?.[0]?.[1]?.blockId === targetSetup.targetId,
      "自定义显示文字不影响 chip 跳转逻辑",
    );

    // ---- 粘贴已复制的块插入引用 ----
    const paste = await ctx.evaluate(async () => {
      const t = window.__t;
      t.hoverKnote(window.__bn.hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(450);
      t.focusEditorEnd();
      const originalRead = navigator.clipboard.read;
      navigator.clipboard.read = async () => [
        {
          types: ["web orca/testrepo"],
          getType: async (type) =>
            new Blob(
              [JSON.stringify({ repoId: window.orca.state.repo, blocks: [window.__bn.targetId] })],
              { type },
            ),
        },
      ];
      try {
        const ed = t.editor();
        const ev = new Event("paste", { bubbles: true, cancelable: true });
        ed.dispatchEvent(ev);
        await t.sleep(500);
      } finally {
        navigator.clipboard.read = originalRead;
      }
      const ed = t.editor();
      const chips = [...(ed?.querySelectorAll(".block-notes-chip") ?? [])].map((c) => ({
        target: c.dataset.targetId,
        text: c.textContent,
        display: c.dataset.display ?? null,
      }));
      return { chips };
    });
    ctx.assert(
      paste.chips?.length === 2 && paste.chips[1].target === String(targetSetup.targetId),
      `粘贴已复制的块插入引用 chip（实际：${JSON.stringify(paste.chips)}）`,
    );
    ctx.assert(
      paste.chips?.[1]?.text?.includes("Target block zebra"),
      "粘贴插入的 chip 显示被引用块文字",
    );

    const pasteSaved = await ctx.evaluate(async () => {
      const t = window.__t;
      t.editor()?.focus();
      await t.saveWithEnter();
      const frag = t.knoteFragments(window.__bn.hostId)[0];
      const fa = frag?.fa ?? {};
      const segs = fa.note?.segs ?? [];
      const refIds = segs.filter((s) => s.t === "r").map((s) => s.v);
      const refs = fa.refs ?? [];
      const blockRefs = (window.orca.state.blocks[window.__bn.hostId]?.refs ?? [])
        .filter((r) => refIds.includes(r.id))
        .map((r) => ({ id: r.id, to: r.to }));
      return { segs, refIds, refs, blockRefs, text: fa.text, noteID: fa.note?.id };
    });
    ctx.assert(pasteSaved.refIds?.length === 2, "保存后 segs 含两个引用段");
    ctx.assert(
      pasteSaved.refs?.length === 2 && pasteSaved.refIds.every((id) => pasteSaved.refs.includes(id)),
      "fa.refs 含 segs 中全部引用 ID",
    );
    ctx.assert(
      pasteSaved.refs.every((id, i, arr) => arr.indexOf(id) === i),
      "fa.refs 去重",
    );
    ctx.assert(
      pasteSaved.blockRefs?.length === 2 && pasteSaved.blockRefs.every((r) => r.to === targetSetup.targetId),
      "两次插入各自创建指向被引用块的 ref",
    );
    ctx.assert(
      pasteSaved.text &&
        Object.keys(pasteSaved.text).length === 1 &&
        pasteSaved.text[`$note-${pasteSaved.noteID}`] === "see 自定义显示Target block zebra",
      `粘贴插入后 fa.text 按 segs 顺序拼接文字段与引用文字（实际：${JSON.stringify(pasteSaved.text)}）`,
    );

    // ---- chip 默认文字不含标签文字（#tag） ----
    const taggedChip = await ctx.evaluate(async () => {
      const t = window.__t;
      const refBlock = window.orca.state.blocks[window.__bn.hostId];
      const taggedHostId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Tagged host block." }],
      );
      await t.sleep(500);
      const r = await t.openNoteAt(taggedHostId, 7, 11);
      if (!r.popupOpen) return { error: "no popup", r };
      t.focusEditorEnd();
      t.type("see ");
      await t.sleep(60);
      const originalRead = navigator.clipboard.read;
      navigator.clipboard.read = async () => [
        {
          types: ["web orca/testrepo"],
          getType: async (type) =>
            new Blob(
              [JSON.stringify({ repoId: window.orca.state.repo, blocks: [window.__bn.taggedTargetId] })],
              { type },
            ),
        },
      ];
      try {
        t.editor().dispatchEvent(new Event("paste", { bubbles: true, cancelable: true }));
        await t.sleep(500);
      } finally {
        navigator.clipboard.read = originalRead;
      }
      const chip = t.editor()?.querySelector(".block-notes-chip");
      const defaultText = chip?.dataset.default ?? null;
      const shownText = chip?.textContent ?? null;
      await t.saveWithEnter();
      const frag = t.knoteFragments(taggedHostId)[0];
      t.hoverKnote(taggedHostId, 0);
      await t.sleep(250);
      const tipChipText = t.tooltip()?.querySelector(".block-notes-chip")?.textContent ?? null;
      return {
        defaultText,
        shownText,
        tipChipText,
        segs: frag?.fa?.note?.segs,
        refs: frag?.fa?.refs,
        text: frag?.fa?.text,
        noteID: frag?.fa?.note?.id,
      };
    });
    ctx.assert(
      taggedChip.defaultText === "Tagged target",
      `chip 默认文字不含尾部标签文字（实际：${JSON.stringify(taggedChip.defaultText)}）`,
    );
    ctx.assert(
      taggedChip.tipChipText === "Tagged target",
      `浮层中的 chip 显示去掉标签后的文字（实际：${JSON.stringify(taggedChip.tipChipText)}）`,
    );
    ctx.assert(
      taggedChip.segs?.some((s) => s.t === "r" && s.a == null) && taggedChip.refs?.length === 1,
      "未自定义显示文字时 segs 不含 a 字段，refs 同步",
    );
    ctx.assert(
      taggedChip.text?.[`$note-${taggedChip.noteID}`] === "see Tagged target",
      `fa.text 中引用文字与 chip 所见一致（去标签，实际：${JSON.stringify(taggedChip.text)}）`,
    );

    // ---- @ 查找候选文字同样去掉标签文字，且无 title 属性 ----
    const mentionTag = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      // 在宿主块中用 @ 查找 "Tagged"
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(450);
      if (!t.editor()) return { error: "no editor" };
      t.focusEditorEnd();
      t.type(" @Tagged");
      await t.sleep(1200);
      const items = [...document.querySelectorAll(".block-notes-mention-item")].map((el) => ({
        text: el.textContent,
        hasTitle: el.hasAttribute("title") || !!el.querySelector("[title]"),
      }));
      const titles = document.querySelectorAll("#block-notes-root [title]").length;
      t.key(t.editor(), "Escape");
      await t.sleep(150);
      t.key(t.editor(), "Escape");
      await t.sleep(400);
      return { items, titles, popupClosed: !t.popup() };
    });
    ctx.assert(
      mentionTag.items?.length > 0 && mentionTag.items.some((x) => x.text === "Tagged target"),
      `@ 候选块显示文字去掉标签文字（实际：${JSON.stringify(mentionTag.items)}）`,
    );
    ctx.assert(
      mentionTag.items?.every((x) => !/#todo/.test(x.text ?? "")),
      "@ 候选项不含尾部标签文字",
    );
    ctx.assert(
      mentionTag.titles === 0 && mentionTag.items?.every((x) => !x.hasTitle),
      "@ 候选列表不带 title 属性",
    );
    ctx.assert(mentionTag.popupClosed, "Esc 关闭查找与编辑框");

    // ---- 编辑态移除 chip 保存：refs 同步 & 引用回收 ----
    const removeChip = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(450);
      const ed = t.editor();
      const chips = [...(ed?.querySelectorAll(".block-notes-chip") ?? [])];
      if (chips.length < 2) return { error: "need 2 chips", count: chips.length };
      const removedTarget = chips[0].getBoundingClientRect();
      chips[0].remove();
      ed.dispatchEvent(new InputEvent("input", { bubbles: true }));
      await t.sleep(80);
      await t.saveWithEnter();
      const frag = t.knoteFragments(hostId)[0];
      const fa = frag?.fa ?? {};
      const segs = fa.note?.segs ?? [];
      const refIds = segs.filter((s) => s.t === "r").map((s) => s.v);
      const block = window.orca.state.blocks[hostId];
      const inlineRefs = (block?.refs ?? []).filter((r) => r.type === 1).map((r) => r.id);
      const target = window.orca.state.blocks[window.__bn.targetId];
      const backRefs = (target?.backRefs ?? []).filter((r) => r.from === hostId).map((r) => r.id);
      return { segs, refs: fa.refs, refIds, inlineRefs, backRefs, text: fa.text, noteID: fa.note?.id };
    });
    ctx.assert(removeChip.refIds?.length === 1, "编辑移除一个 chip 后 segs 只剩一个引用段");
    ctx.assert(
      removeChip.refs?.length === 1 && removeChip.refs[0] === removeChip.refIds[0],
      "移除 chip 后 fa.refs 与实际引用段同步",
    );
    ctx.assert(
      removeChip.inlineRefs?.length === 1 && removeChip.inlineRefs[0] === removeChip.refIds[0],
      `被移除 chip 的引用记录被回收（block refs=${JSON.stringify(removeChip.inlineRefs)}）`,
    );
    ctx.assert(
      removeChip.backRefs?.length === 1 && removeChip.backRefs[0] === removeChip.refIds[0],
      `被引用块 backRefs 同步回收（backRefs=${JSON.stringify(removeChip.backRefs)}）`,
    );
    ctx.assert(
      removeChip.text &&
        Object.keys(removeChip.text).length === 1 &&
        removeChip.text[`$note-${removeChip.noteID}`] === "see Target block zebra",
      `移除 chip 后 fa.text 同步更新（实际：${JSON.stringify(removeChip.text)}）`,
    );

    // ---- 删除带引用的备注：清理格式并回收引用，撤销恢复 ----
    const delRefNote = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(400);
      const delBtn = t.popup()?.querySelector(".block-notes-btn-danger");
      if (!delBtn) return { error: "no delete button" };
      delBtn.click();
      await t.sleep(900);
      const block = window.orca.state.blocks[hostId];
      const inlineRefs = (block?.refs ?? []).filter((r) => r.type === 1).map((r) => r.to);
      const target = window.orca.state.blocks[window.__bn.targetId];
      const backRefs = (target?.backRefs ?? []).filter((r) => r.from === hostId).length;
      return {
        content: t.content(hostId),
        knoteSpans: t.knoteSpans(hostId).length,
        inlineRefs,
        backRefs,
        popupClosed: !t.popup(),
      };
    });
    ctx.assert(delRefNote.popupClosed, "删除带引用的备注后编辑框关闭");
    ctx.assert(
      (delRefNote.content ?? []).every((f) => {
        const formats = typeof f.f === "string" ? f.f.split("+") : [];
        return (
          !formats.includes("knote") &&
          f.fa?.note == null &&
          f.fa?.noteID == null &&
          f.fa?.refs == null &&
          f.fa?.text == null
        );
      }),
      "删除后备注 fragment 的 knote 格式与 fa 清理干净",
    );
    ctx.assert(delRefNote.knoteSpans === 0, "删除后无 .knote 高亮残留");
    ctx.assert(
      delRefNote.inlineRefs?.length === 0 && delRefNote.backRefs === 0,
      `删除后备注专用引用被回收（inlineRefs=${JSON.stringify(delRefNote.inlineRefs)}, backRefs=${delRefNote.backRefs}）`,
    );

    const undoDelRef = await ctx.evaluate(async () => {
      const t = window.__t;
      await window.orca.commands.invokeCommand("core.editor.undo");
      await t.sleep(900);
      const hostId = window.__bn.hostId;
      const frags = t.knoteFragments(hostId);
      const refs = frags[0]?.fa?.refs ?? [];
      const blockRefs = (window.orca.state.blocks[hostId]?.refs ?? []).filter((r) => refs.includes(r.id)).length;
      const note = frags[0]?.fa?.note;
      return {
        frags: frags.length,
        refs,
        blockRefs,
        spans: t.knoteSpans(hostId).length,
        text: frags[0]?.fa?.text,
        noteID: note?.id,
      };
    });
    ctx.assert(
      undoDelRef.frags === 1 && undoDelRef.refs.length === 1 && undoDelRef.blockRefs === 1,
      "撤销恢复带引用的备注（含引用记录）",
    );
    ctx.assert(undoDelRef.spans === 1, "撤销后高亮恢复");
    ctx.assert(
      undoDelRef.text?.[`$note-${undoDelRef.noteID}`] === "see Target block zebra",
      `撤销后 fa.note/fa.text 一并恢复（实际：${JSON.stringify(undoDelRef.text)}）`,
    );

    // ---- 撤销新增备注 ----
    const seed = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      // 先把上面的备注删掉，再新建一条用于停用/再启用验证
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      t.tooltip()?.click();
      await t.sleep(400);
      t.popup()?.querySelector(".block-notes-btn-danger")?.click();
      await t.sleep(800);
      const r = await t.openNoteAt(hostId, 5, 13);
      if (!r.popupOpen) return { error: "no popup", r };
      t.focusEditorEnd();
      t.type("持久备注");
      await t.sleep(80);
      await t.saveWithEnter();
      const afterAdd = { frags: t.knoteFragments(hostId).length, spans: t.knoteSpans(hostId).length };
      return afterAdd;
    });
    ctx.assert(seed.frags === 1 && seed.spans === 1, "为停用/再启用验证重新添加一条备注");

    const undoAdd = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      await window.orca.commands.invokeCommand("core.editor.undo");
      await t.sleep(900);
      const undone = { frags: t.knoteFragments(hostId).length, spans: t.knoteSpans(hostId).length };
      await window.orca.commands.invokeCommand("core.editor.redo");
      await t.sleep(900);
      const redone = { frags: t.knoteFragments(hostId).length, spans: t.knoteSpans(hostId).length };
      return { undone, redone };
    });
    ctx.assert(
      undoAdd.undone.frags === 0 && undoAdd.undone.spans === 0,
      `撤销可回退新增的备注（frags=${undoAdd.undone.frags}, spans=${undoAdd.undone.spans}）`,
    );
    ctx.assert(
      undoAdd.redone.frags === 1 && undoAdd.redone.spans === 1,
      `重做可恢复新增的备注（frags=${undoAdd.redone.frags}, spans=${undoAdd.redone.spans}）`,
    );

    // ---- 镜像块中的备注：读取与编辑 ----
    const mirror = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn.hostId;
      const journal = window.__bn.journal;
      const mirrorBlockId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        journal,
        "lastChild",
        [{ t: "t", v: "placeholder" }],
      );
      await t.sleep(300);
      const mirrorRefId = await window.orca.commands.invokeEditorCommand(
        "core.editor.createRef",
        null,
        mirrorBlockId,
        hostId,
        1,
      );
      await window.orca.commands.invokeEditorCommand(
        "core.editor.setBlocksContent",
        null,
        [{ id: mirrorBlockId, content: [{ t: "r", v: mirrorRefId }] }],
        false,
      );
      await t.sleep(300);
      await window.orca.commands.invokeEditorCommand("core.editor.makeMirror", null, mirrorBlockId);
      await t.sleep(900);
      const mirrorEl = document.querySelector(`.orca-block[data-id="${mirrorBlockId}"]`);
      const span = mirrorEl?.querySelector(".orca-inline.knote");
      if (!span) return { error: "no knote span in mirror", mirrorId: mirrorEl?.dataset.mirrorId };
      const r = span.getBoundingClientRect();
      span.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
        }),
      );
      await t.sleep(250);
      const tipBody = t.tooltip()?.querySelector(".block-notes-tooltip-body")?.textContent ?? null;
      t.tooltip()?.click();
      await t.sleep(450);
      const ed = t.editor();
      const prefilled = ed?.textContent ?? null;
      if (!ed) return { tipBody, prefilled, error: "no editor from mirror" };
      t.focusEditorEnd();
      t.type("（镜像编辑）");
      await t.sleep(80);
      await t.saveWithEnter();
      const hostFrags = t.knoteFragments(hostId);
      return {
        tipBody,
        prefilled,
        mirrorDomId: mirrorEl?.dataset.mirrorId,
        hostFrags: hostFrags.map((x) => ({ segs: x.fa.note.segs, noteID: x.fa.note.id, text: x.fa.text })),
        mirrorSpans: t.knoteSpans(mirrorBlockId).length,
        popupClosed: !t.popup(),
      };
    });
    ctx.assert(mirror.tipBody === "持久备注", `镜像块中 hover 备注高亮显示同一备注（实际：${mirror.tipBody}）`);
    ctx.assert(mirror.prefilled === "持久备注", "从镜像块打开的编辑框预填原备注");
    ctx.assert(mirror.popupClosed, "镜像块中编辑保存后编辑框关闭");
    ctx.assert(
      mirror.hostFrags?.length === 1 && mirror.hostFrags[0].segs?.[0]?.v === "持久备注（镜像编辑）",
      `镜像块中编辑备注会同步更新原块 fragments（实际：${JSON.stringify(mirror.hostFrags)}）`,
    );
    ctx.assert(mirror.mirrorSpans >= 1, "镜像块中的备注高亮保持更新");
    ctx.assert(
      mirror.hostFrags?.[0]?.text?.[`$note-${mirror.hostFrags[0].noteID}`] === "持久备注（镜像编辑）",
      "镜像块编辑后原块 fa.text 同步更新",
    );

    // ---- 首个片段为不可编辑引用（DOM 前置 orca-none-selectable）时仍能按 DOM 顺序定位备注 ----
    const refFirst = await ctx.evaluate(async () => {
      const t = window.__t;
      const journal = window.__bn.journal;
      const blockId = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        journal,
        "lastChild",
        [{ t: "t", v: "x" }],
      );
      await t.sleep(400);
      const refId = await window.orca.commands.invokeEditorCommand(
        "core.editor.createRef",
        null,
        blockId,
        window.__bn.targetId,
        1,
      );
      await window.orca.commands.invokeEditorCommand(
        "core.editor.setBlocksContent",
        null,
        [{ id: blockId, content: [{ t: "r", v: refId }, { t: "t", v: " rest text" }] }],
        false,
      );
      await t.sleep(700);
      const contentEl = t.contentEl(blockId);
      const leadingNone = !!contentEl?.children[0]?.classList.contains("orca-none-selectable");
      const spans = [...(contentEl?.children ?? [])].filter((el) => el.classList.contains("orca-inline"));
      const textSpan = spans[1];
      if (!textSpan?.firstChild) return { leadingNone, error: "no text span", spanCount: spans.length };
      contentEl.closest(".orca-block-editor")?.focus();
      const range = document.createRange();
      range.setStart(textSpan.firstChild, 1);
      range.setEnd(textSpan.firstChild, 5);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await t.sleep(450);
      document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button")?.click();
      await t.sleep(450);
      const popupOpen = !!t.popup();
      if (popupOpen) {
        t.focusEditorEnd();
        t.type("参考备注");
        await t.sleep(80);
        await t.saveWithEnter();
      }
      const frags = t.knoteFragments(blockId);
      const span = t.knoteSpans(blockId)[0];
      let tipBody = null;
      if (span) {
        const sr = span.getBoundingClientRect();
        span.dispatchEvent(
          new MouseEvent("mousemove", {
            clientX: sr.left + sr.width / 2,
            clientY: sr.top + sr.height / 2,
            bubbles: true,
          }),
        );
        await t.sleep(300);
        tipBody = t.tooltip()?.querySelector(".block-notes-tooltip-body")?.textContent ?? null;
      }
      return {
        leadingNone,
        popupOpen,
        frags: frags.map((x) => ({ i: x.i, note: x.fa.note, text: x.fa.text })),
        tipBody,
      };
    });
    ctx.assert(refFirst.leadingNone === true, "首个片段为引用时块内容前置 orca-none-selectable 占位");
    ctx.assert(refFirst.popupOpen === true, "前置不可编辑片段时仍可对后续文字添加备注");
    ctx.assert(
      refFirst.frags?.length === 1 &&
        refFirst.frags[0].i === 2 &&
        refFirst.frags[0].note?.segs?.[0]?.v === "参考备注" &&
        refFirst.frags[0].text?.[`$note-${refFirst.frags[0].note?.id}`] === "参考备注",
      `备注写入正确片段且 fa.note/fa.text 结构正确（实际：${JSON.stringify(refFirst.frags)}）`,
    );
    ctx.assert(
      refFirst.tipBody === "参考备注",
      `前置 orca-none-selectable 时仍能通过 DOM 顺序定位到备注并悬停显示（实际：${JSON.stringify(refFirst.tipBody)}）`,
    );

    // ---- 旧 notes 属性不再使用 ----
    const noOldProp = await ctx.evaluate(() => {
      const blocks = Object.values(window.orca.state.blocks);
      return {
        oldNotes: blocks.filter((b) => (b.properties ?? []).some((p) => p.name === "notes")).length,
        hasLayerClass: !!document.querySelector(".block-notes-layer"),
      };
    });
    ctx.assert(noOldProp.oldNotes === 0, "不再写入旧的 notes 块属性");
    ctx.assert(!noOldProp.hasLayerClass, "插件容器只有单层（无 .block-notes-layer）");
  },

  async disabled(ctx) {
    const info = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn?.hostId;
      const frags = hostId ? t.knoteFragments(hostId) : [];
      return {
        enabled: window.orca.state.plugins["block-notes"]?.enabled === true,
        layer: !!document.getElementById("block-notes-root"),
        overlays: document.querySelectorAll(".block-notes-tooltip, .block-notes-popup").length,
        cmd: !!window.orca.state.commands["block-notes.addNote"],
        toolbar: !!window.orca.state.toolbarButtons["block-notes.noteButton"],
        cssRole: [...document.querySelectorAll("style[data-role]")].some(
          (e) => e.getAttribute("data-role") === "block-notes-style",
        ),
        dataKept: frags.length,
      };
    });
    ctx.assert(!info.enabled, "停用后 orca.state.plugins[block-notes].enabled 为 false");
    ctx.assert(!info.layer, "停用后移除 #block-notes-root 图层 DOM");
    ctx.assert(info.overlays === 0, "停用后无浮层/弹窗残留");
    ctx.assert(!info.cmd && !info.toolbar, "停用后命令与工具条按钮已注销");
    ctx.assert(!info.cssRole, "停用后 block-notes-style 样式已移除");
    ctx.assert(info.dataKept === 1, "停用插件不删除块里的 knote 格式数据");

    const listeners = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn?.hostId;
      if (!hostId) return { tooltip: false };
      const spans = document.querySelectorAll(".orca-inline.knote");
      spans.forEach((span) => {
        const r = span.getBoundingClientRect();
        span.dispatchEvent(
          new MouseEvent("mousemove", { clientX: r.left + 1, clientY: r.top + 1, bubbles: true }),
        );
      });
      await t.sleep(300);
      const hl = spans[0] ? getComputedStyle(spans[0]).backgroundColor : null;
      return { tooltip: !!t.tooltip(), bg: hl };
    });
    ctx.assert(!listeners.tooltip, "停用后鼠标悬停不再弹出备注浮层（监听已移除）");
    ctx.assert(
      !listeners.bg || listeners.bg === "rgba(0, 0, 0, 0)",
      "停用后 .knote 高亮样式已移除",
    );
  },

  async reenabled(ctx) {
    const info = await ctx.evaluate(async () => {
      const t = window.__t;
      await t.sleep(600);
      const hostId = window.__bn?.hostId;
      return {
        enabled: window.orca.state.plugins["block-notes"]?.enabled === true,
        cmd: !!window.orca.state.commands["block-notes.addNote"],
        hasArgs: window.orca.state.commands["block-notes.addNote"]?.hasArgs === true,
        toolbar: !!window.orca.state.toolbarButtons["block-notes.noteButton"],
        layer: !!document.getElementById("block-notes-root"),
        spans: hostId ? t.knoteSpans(hostId).length : 0,
        frags: hostId ? t.knoteFragments(hostId).length : 0,
      };
    });
    ctx.assert(info.enabled, "再次启用后插件处于 enabled");
    ctx.assert(info.cmd && info.toolbar, "再次启用后命令与工具条按钮重新注册");
    ctx.assert(!info.hasArgs, "再次启用后命令同样未设置 hasArgs");
    ctx.assert(info.layer, "再次启用后图层重新挂载");
    ctx.assert(info.spans >= 1 && info.frags >= 1, "再次启用后已有 knote 备注恢复高亮");

    const hover = await ctx.evaluate(async () => {
      const t = window.__t;
      const hostId = window.__bn?.hostId;
      if (!hostId) return { shown: false };
      t.hoverKnote(hostId, 0);
      await t.sleep(250);
      const el = t.tooltip();
      return { shown: !!el, body: el?.querySelector(".block-notes-tooltip-body")?.textContent ?? null };
    });
    ctx.assert(
      hover.shown && hover.body === "持久备注（镜像编辑）",
      `再次启用后悬停可查看原备注（shown=${hover.shown}, body=${JSON.stringify(hover.body)}）`,
    );
  },
};
