"use strict";

module.exports = {
  async enabled(ctx) {
    const name = ctx.pluginName;

    const info = await ctx.evaluate((name) => ({
      cmd: !!window.orca.state.commands[`${name}.addNote`],
      toolbar: !!window.orca.state.toolbarButtons[`${name}.noteButton`],
      cssRoles: [...document.querySelectorAll("style[data-role], link[data-role]")]
        .map((e) => e.getAttribute("data-role"))
        .filter((r) => r && r.includes(name)),
      layer: !!document.getElementById("block-notes-root"),
    }), name);
    ctx.assert(info.cmd, "启用后注册了 block-notes.addNote 编辑器命令");
    ctx.assert(info.toolbar, "启用后注册了 block-notes.noteButton 工具条按钮");
    ctx.assert(info.cssRoles.includes("block-notes-style"), "启用后注入了 block-notes-style 样式");
    ctx.assert(info.layer, "启用后挂载了 #block-notes-root 图层");

    const sel = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      window.__bn = {};
      const blocks = Object.values(window.orca.state.blocks);
      const journal =
        blocks.find((b) => (b.properties ?? []).some((p) => p.name === "_repr" && p.value?.type === "journal")) ??
        blocks[0];
      const id = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        journal,
        "lastChild",
        [{ t: "t", v: "Alpha beta gamma delta epsilon." }],
      );
      await sleep(400);
      window.__bn.blockId = id;
      const blockEl = document.querySelector(`.orca-block[data-id="${id}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("Alpha beta")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 6);
      range.setEnd(tn, 10);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const tb = document.querySelector(".orca-editor-toolbar");
      const btn = tb?.querySelector("button i.ti-note")?.closest("button");
      return {
        blockId: id,
        toolbarExists: !!tb,
        btnFound: !!btn,
        cursor: JSON.parse(JSON.stringify(window.orca.utils.getCursorDataFromSelection(window.getSelection()))),
      };
    });
    ctx.assert(sel.blockId > 0, "在隔离实例里创建了测试文本块");
    ctx.assert(sel.toolbarExists, "选中文字后弹出编辑工具条");
    ctx.assert(sel.btnFound, "编辑工具条中出现「备注」按钮（ti-note）");
    ctx.assert(
      sel.cursor && sel.cursor.anchor.offset === 6 && sel.cursor.focus.offset === 10,
      "选中文字的 cursor 数据为 beta [6,10)",
    );

    const popup = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button" };
      const key = Object.keys(btn).find((k) => k.startsWith("__reactProps"));
      const props = key ? btn[key] : null;
      const evt = { preventDefault() {}, stopPropagation() {}, nativeEvent: { button: 0 }, button: 0, currentTarget: btn, target: btn };
      props?.onMouseDown?.(evt);
      await props?.onClick?.(evt);
      await sleep(400);
      const el = document.querySelector(".block-notes-popup");
      const ta = el?.querySelector("textarea.block-notes-textarea");
      return {
        popupOpen: !!el,
        hasTextarea: !!ta,
        quote: el?.querySelector(".block-notes-popup-quote")?.textContent ?? null,
        focused: document.activeElement === ta,
      };
    });
    ctx.assert(popup.popupOpen, "点击工具条「备注」按钮弹出多行输入框");
    ctx.assert(popup.hasTextarea, "弹出层包含 textarea");
    ctx.assert(popup.quote === "beta", "弹出层显示所选文字片段 beta");
    ctx.assert(popup.focused, "textarea 自动获得焦点");

    const shift = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "no textarea" };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "第一行");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      const ev = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true });
      ta.dispatchEvent(ev);
      await sleep(250);
      return {
        defaultPrevented: ev.defaultPrevented,
        popupStill: !!document.querySelector(".block-notes-popup"),
        valueNow: document.querySelector(".block-notes-textarea")?.value ?? null,
      };
    });
    ctx.assert(!shift.defaultPrevented, "Shift+Enter 未被拦截（允许换行）");
    ctx.assert(shift.popupStill, "Shift+Enter 后输入框仍打开、未保存");
    ctx.assert(shift.valueNow === "第一行", "Shift+Enter 后已输入内容保留");

    const saved = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ta = document.querySelector(".block-notes-textarea");
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "第一行\n第二行");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const blockId = window.__bn.blockId;
      const block = window.orca.state.blocks[blockId];
      const prop = block?.properties?.find((p) => p.name === "notes");
      const hl = [...document.querySelectorAll(".block-notes-hl")].map((e) => ({
        left: parseFloat(e.style.left),
        top: parseFloat(e.style.top),
        width: parseFloat(e.style.width),
        height: parseFloat(e.style.height),
      }));
      const blockEl = document.querySelector(`.orca-block[data-id="${blockId}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("Alpha beta")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 6);
      range.setEnd(tn, 10);
      const rect = range.getBoundingClientRect();
      return {
        popupClosed: !document.querySelector(".block-notes-popup"),
        propType: prop?.type ?? null,
        notes: prop?.value == null ? null : JSON.parse(JSON.stringify(prop.value)),
        highlights: hl,
        textRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      };
    });
    ctx.assert(saved.popupClosed, "Enter 保存后输入框关闭");
    ctx.assert(saved.propType === 0, "notes 属性类型为 JSON（0）");
    ctx.assert(Array.isArray(saved.notes) && saved.notes.length === 1, "块 notes 属性为数组且含 1 条备注");
    const note = (saved.notes ?? [])[0] ?? {};
    ctx.assert(typeof note.id === "string" && note.id.length > 0, "备注有唯一 id");
    ctx.assert(note.text === "beta" && note.start === 6 && note.end === 10, "备注记录选中文字快照与区间 [6,10)");
    ctx.assert(note.note === "第一行\n第二行", "备注正文（含 Shift+Enter 换行）已保存");
    ctx.assert(
      typeof note.createdAt === "number" && typeof note.updatedAt === "number",
      "备注有 createdAt / updatedAt 时间戳",
    );
    ctx.assert(saved.highlights.length >= 1, "已备注文字出现高亮图层");
    const h0 = saved.highlights[0];
    if (h0) {
      ctx.assert(
        Math.abs(h0.left - saved.textRect.left) < 3 &&
          Math.abs(h0.top - saved.textRect.top) < 3 &&
          Math.abs(h0.width - saved.textRect.width) < 4,
        "高亮矩形与文字位置对齐",
      );
    }

    const tip = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const hl = document.querySelector(".block-notes-hl");
      const r = hl.getBoundingClientRect();
      document.dispatchEvent(
        new MouseEvent("mousemove", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }),
      );
      await sleep(250);
      const el = document.querySelector(".block-notes-tooltip");
      const cs = el ? getComputedStyle(el) : null;
      return {
        shown: !!el,
        body: el?.querySelector(".block-notes-tooltip-body")?.textContent ?? null,
        hint: el?.querySelector(".block-notes-tooltip-hint")?.textContent ?? null,
        position: cs?.position ?? null,
        borderLeftWidth: cs?.borderLeftWidth ?? null,
        activeHighlights: document.querySelectorAll(".block-notes-hl-active").length,
      };
    });
    ctx.assert(tip.shown, "hover 有备注的文字出现备注浮层");
    ctx.assert(tip.body === "第一行\n第二行", "浮层显示备注正文（保留换行）");
    ctx.assert(/Click to edit|点击编辑/.test(tip.hint ?? ""), "浮层显示「点击编辑」提示");
    ctx.assert(tip.position === "fixed" && tip.borderLeftWidth === "4px", "浮层使用自定义样式（非默认 Tooltip）");
    ctx.assert(tip.activeHighlights >= 1, "hover 时高亮进入 active 状态");

    const edit = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const tip = document.querySelector(".block-notes-tooltip");
      if (!tip) return { error: "no tooltip" };
      const key = Object.keys(tip).find((k) => k.startsWith("__reactProps"));
      const props = key ? tip[key] : null;
      const evt = { preventDefault() {}, stopPropagation() {}, nativeEvent: {}, currentTarget: tip, target: tip };
      if (props?.onClick) await props.onClick(evt);
      else tip.click();
      await sleep(400);
      const popup = document.querySelector(".block-notes-popup");
      const ta = popup?.querySelector("textarea.block-notes-textarea");
      const buttons = [...(popup?.querySelectorAll("button") ?? [])].map((b) => b.textContent ?? "");
      return {
        popupOpen: !!popup,
        value: ta?.value ?? null,
        focused: document.activeElement === ta,
        hasDelete: buttons.some((t) => /Delete|删除/i.test(t)),
        tooltipGone: !document.querySelector(".block-notes-tooltip"),
      };
    });
    ctx.assert(edit.popupOpen, "点击备注浮层打开编辑弹窗");
    ctx.assert(edit.value === "第一行\n第二行", "编辑弹窗预填原备注内容");
    ctx.assert(edit.focused, "编辑弹窗 textarea 获得焦点");
    ctx.assert(edit.hasDelete, "编辑弹窗有「删除」按钮");
    ctx.assert(edit.tooltipGone, "打开编辑弹窗后浮层隐藏");

    const edited = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const ta = document.querySelector(".block-notes-textarea");
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "已更新备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const block = window.orca.state.blocks[window.__bn.blockId];
      const notes = block?.properties?.find((p) => p.name === "notes")?.value;
      return {
        popupClosed: !document.querySelector(".block-notes-popup"),
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
      };
    });
    ctx.assert(edited.popupClosed, "编辑后 Enter 保存并关闭弹窗");
    ctx.assert(edited.notes?.length === 1 && edited.notes[0].note === "已更新备注", "备注正文已更新");
    ctx.assert(edited.notes?.[0]?.id === note.id, "更新保留同一条备注 id");
    ctx.assert(edited.notes?.[0]?.updatedAt >= note.updatedAt, "updatedAt 已刷新");
    ctx.assert(edited.notes?.[0]?.createdAt === note.createdAt, "createdAt 不变");

    const second = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const blockId = window.__bn.blockId;
      const blockEl = document.querySelector(`.orca-block[data-id="${blockId}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("Alpha beta gamma delta")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 17);
      range.setEnd(tn, 22);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button for second selection" };
      const key = Object.keys(btn).find((k) => k.startsWith("__reactProps"));
      const props = key ? btn[key] : null;
      const evt = { preventDefault() {}, stopPropagation() {}, nativeEvent: { button: 0 }, button: 0, currentTarget: btn, target: btn };
      props?.onMouseDown?.(evt);
      await props?.onClick?.(evt);
      await sleep(400);
      const popup = document.querySelector(".block-notes-popup");
      const ta = popup?.querySelector("textarea.block-notes-textarea");
      if (!ta) return { error: "popup not open", popup: !!popup };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "第二条备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const notes = window.orca.state.blocks[blockId]?.properties?.find((p) => p.name === "notes")?.value;
      return {
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
        hlCount: document.querySelectorAll(".block-notes-hl").length,
        popupClosed: !document.querySelector(".block-notes-popup"),
      };
    });
    ctx.assert(second.notes?.length === 2, "同一块内可有多段文字分别备注（notes 数组长度 2）");
    ctx.assert(
      second.notes?.[1]?.text === "delta" && second.notes?.[1]?.start === 17 && second.notes?.[1]?.end === 22,
      "第二条备注记录 delta 区间 [17,22)",
    );
    ctx.assert(second.notes?.[1]?.note === "第二条备注", "第二条备注正文正确");
    ctx.assert(second.hlCount >= 2, "两条备注都有对应高亮");

    const tip2 = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const hls = [...document.querySelectorAll(".block-notes-hl")].sort(
        (a, b) => parseFloat(a.style.left) - parseFloat(b.style.left),
      );
      let matched = null;
      for (const hl of hls) {
        const r = hl.getBoundingClientRect();
        document.dispatchEvent(
          new MouseEvent("mousemove", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }),
        );
        await sleep(150);
        const body = document.querySelector(".block-notes-tooltip-body")?.textContent ?? null;
        if (body === "第二条备注") {
          matched = body;
          break;
        }
      }
      return { matched };
    });
    ctx.assert(tip2.matched === "第二条备注", "hover 第二段文字显示它自己的备注");

    const del = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const blockId = window.__bn.blockId;
      const blockEl = document.querySelector(`.orca-block[data-id="${blockId}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("Alpha beta gamma delta")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 11);
      range.setEnd(tn, 16);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button for third selection" };
      const key = Object.keys(btn).find((k) => k.startsWith("__reactProps"));
      const props = key ? btn[key] : null;
      const evt = { preventDefault() {}, stopPropagation() {}, nativeEvent: { button: 0 }, button: 0, currentTarget: btn, target: btn };
      props?.onMouseDown?.(evt);
      await props?.onClick?.(evt);
      await sleep(400);
      let ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "popup not open for third note" };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "临时备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const hls = [...document.querySelectorAll(".block-notes-hl")];
      let tipFound = false;
      for (const hl of hls) {
        const r = hl.getBoundingClientRect();
        document.dispatchEvent(
          new MouseEvent("mousemove", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }),
        );
        await sleep(150);
        if ((document.querySelector(".block-notes-tooltip-body")?.textContent ?? null) === "临时备注") {
          tipFound = true;
          break;
        }
      }
      if (!tipFound) return { error: "tooltip not found for temp note" };
      const tip = document.querySelector(".block-notes-tooltip");
      const tipKey = Object.keys(tip).find((k) => k.startsWith("__reactProps"));
      const tipProps = tipKey ? tip[tipKey] : null;
      if (tipProps?.onClick) await tipProps.onClick(evt);
      else tip.click();
      await sleep(400);
      const popup = document.querySelector(".block-notes-popup");
      const delBtn = [...(popup?.querySelectorAll("button") ?? [])].find((b) => /Delete|删除/i.test(b.textContent ?? ""));
      if (!delBtn) return { error: "no delete button" };
      const delKey = Object.keys(delBtn).find((k) => k.startsWith("__reactProps"));
      const delProps = delKey ? delBtn[delKey] : null;
      if (delProps?.onClick) await delProps.onClick(evt);
      else delBtn.click();
      await sleep(700);
      const notes = window.orca.state.blocks[blockId]?.properties?.find((p) => p.name === "notes")?.value;
      return {
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
        popupClosed: !document.querySelector(".block-notes-popup"),
        hlCount: document.querySelectorAll(".block-notes-hl").length,
      };
    });
    ctx.assert(del.notes?.length === 2, "删除按钮移除临时备注后 notes 长度回到 2");
    ctx.assert(del.popupClosed, "删除后备注弹窗关闭");
    ctx.assert(del.hlCount === 2, "删除后高亮数量同步为 2");

    const undo = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const blockId = window.__bn.blockId;
      const read = () => {
        const v = window.orca.state.blocks[blockId]?.properties?.find((p) => p.name === "notes")?.value;
        return v == null ? null : JSON.parse(JSON.stringify(v));
      };
      await window.orca.commands.invokeCommand("core.editor.undo");
      await sleep(600);
      const afterUndo = read();
      await window.orca.commands.invokeCommand("core.editor.redo");
      await sleep(600);
      const afterRedo = read();
      return { undoLen: afterUndo?.length ?? null, redoLen: afterRedo?.length ?? null };
    });
    ctx.assert(undo.undoLen === 3, "编辑器撤销可恢复被删除的备注");
    ctx.assert(undo.redoLen === 2, "编辑器重做再次删除该备注");

    const frag = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const refBlock = window.orca.state.blocks[window.__bn.blockId];
      const id = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: "Prefix " }, { t: "t", v: "bold", f: "b" }, { t: "t", v: " suffix tail." }],
      );
      await sleep(500);
      window.__bn.block2 = id;
      const blockEl = document.querySelector(`.orca-block[data-id="${id}"]`);
      const nodes = [];
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").length > 0) nodes.push(n);
      }
      const range = document.createRange();
      range.setStart(nodes[0], 3);
      range.setEnd(nodes[nodes.length - 1], 4);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button for fragment selection", textNodes: nodes.map((x) => x.nodeValue) };
      btn.click();
      await sleep(450);
      const ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "popup not open for fragment selection", content: JSON.parse(JSON.stringify(window.orca.state.blocks[id].content)) };
      const quote = document.querySelector(".block-notes-popup-quote")?.textContent ?? null;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "跨片段备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const notes = window.orca.state.blocks[id]?.properties?.find((p) => p.name === "notes")?.value;
      return {
        quote,
        textNodes: nodes.map((x) => x.nodeValue),
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
        hlCount: document.querySelectorAll(".block-notes-hl").length,
      };
    });
    ctx.assert(frag.quote === "fix bold suf", `跨片段选中时弹窗显示完整文字（实际：${frag.quote}）`);
    ctx.assert(
      frag.notes?.[0]?.text === "fix bold suf" && frag.notes?.[0]?.start === 3 && frag.notes?.[0]?.end === 15,
      "跨格式片段的备注记录正确区间 [3,15)",
    );
    ctx.assert(frag.notes?.[0]?.note === "跨片段备注", "跨片段备注正文保存");
    ctx.assert(frag.hlCount >= 3, "跨片段备注的高亮图层已渲染");

    const reversed = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const id = window.__bn.block2;
      const blockEl = document.querySelector(`.orca-block[data-id="${id}"]`);
      const nodes = [];
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").length > 0) nodes.push(n);
      }
      const selection = window.getSelection();
      selection.setBaseAndExtent(nodes[1], 3, nodes[0], 4);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const cd = window.orca.utils.getCursorDataFromSelection(window.getSelection());
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button for reversed selection", cd: cd ? JSON.parse(JSON.stringify(cd)) : null };
      btn.click();
      await sleep(450);
      const ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "popup not open for reversed selection" };
      const quote = document.querySelector(".block-notes-popup-quote")?.textContent ?? null;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "反向选择备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const notes = window.orca.state.blocks[id]?.properties?.find((p) => p.name === "notes")?.value;
      return {
        isForward: cd?.isForward ?? null,
        quote,
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
      };
    });
    ctx.assert(reversed.isForward === false, "反向选择的 cursor 数据 isForward=false");
    ctx.assert(reversed.quote === "ix bol", `反向选择弹窗显示归一化后的文字（实际：${reversed.quote}）`);
    ctx.assert(
      reversed.notes?.[1]?.text === "ix bol" && reversed.notes?.[1]?.start === 4 && reversed.notes?.[1]?.end === 10,
      "反向选择保存为正向区间 [4,10)",
    );

    const crossBlock = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const blockEl1 = document.querySelector(`.orca-block[data-id="${window.__bn.blockId}"]`);
      const blockEl2 = document.querySelector(`.orca-block[data-id="${window.__bn.block2}"]`);
      const findText = (root) => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = walker.nextNode())) if ((n.nodeValue ?? "").length > 0) return n;
        return null;
      };
      const tn1 = findText(blockEl1);
      const tn2 = findText(blockEl2);
      const range = document.createRange();
      range.setStart(tn1, 2);
      range.setEnd(tn2, 3);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(300);
      const cd = window.orca.utils.getCursorDataFromSelection(window.getSelection());
      const before = JSON.parse(JSON.stringify(window.orca.state.notifications ?? [])).length;
      const ret = await window.orca.commands.invokeEditorCommand("block-notes.addNote", cd);
      await sleep(400);
      const notifications = JSON.parse(JSON.stringify(window.orca.state.notifications ?? [])).slice(before);
      return {
        crossBlockCursor: cd ? cd.anchor.blockId !== cd.focus.blockId : null,
        ret: ret === undefined ? null : ret,
        popupOpen: !!document.querySelector(".block-notes-popup"),
        notifications,
      };
    });
    ctx.assert(crossBlock.crossBlockCursor === true, "跨块选择的 cursor 落在不同块");
    ctx.assert(!crossBlock.popupOpen, "跨块选择不打开备注弹窗");
    ctx.assert(
      (crossBlock.notifications ?? []).some((n) => n.type === "warn" && /select|选中/i.test(n.message ?? "")),
      "跨块选择给出 warn 提示",
    );

    const relocated = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const blockId = window.__bn.blockId;
      await window.orca.commands.invokeEditorCommand(
        "core.editor.setBlocksContent",
        null,
        [{ id: blockId, content: [{ t: "t", v: "XYZ Alpha beta gamma delta epsilon." }] }],
        false,
      );
      await sleep(800);
      const blockEl = document.querySelector(`.orca-block[data-id="${blockId}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("XYZ Alpha beta")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 10);
      range.setEnd(tn, 14);
      const betaRect = range.getBoundingClientRect();
      const hls = [...document.querySelectorAll(".block-notes-hl")].map((e) => e.getBoundingClientRect());
      let nearest = null;
      for (const r of hls) {
        const d = Math.abs(r.left - betaRect.left) + Math.abs(r.top - betaRect.top);
        if (nearest == null || d < nearest) nearest = d;
      }
      // hover the relocated beta highlight
      let tipBody = null;
      for (const el of document.querySelectorAll(".block-notes-hl")) {
        const r = el.getBoundingClientRect();
        document.dispatchEvent(new MouseEvent("mousemove", { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
        await sleep(150);
        if ((document.querySelector(".block-notes-tooltip-body")?.textContent ?? null) === "已更新备注") {
          tipBody = "已更新备注";
          break;
        }
      }
      return { hlCount: hls.length, nearestDiff: nearest, tipBody };
    });
    ctx.assert(relocated.nearestDiff != null && relocated.nearestDiff < 4, "块文字前插入内容后备注高亮按文字重新定位到新位置");
    ctx.assert(relocated.tipBody === "已更新备注", "重新定位后的高亮仍显示原备注");

    const relocatedEdit = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const tip = document.querySelector(".block-notes-tooltip");
      const key = Object.keys(tip).find((k) => k.startsWith("__reactProps"));
      const props = key ? tip[key] : null;
      const evt = { preventDefault() {}, stopPropagation() {}, nativeEvent: {}, currentTarget: tip, target: tip };
      if (props?.onClick) await props.onClick(evt);
      else tip.click();
      await sleep(400);
      const ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "edit popup not open after relocation" };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "更新后重新定位");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const notes = window.orca.state.blocks[window.__bn.blockId]?.properties?.find((p) => p.name === "notes")?.value;
      return { notes: notes == null ? null : JSON.parse(JSON.stringify(notes)) };
    });
    ctx.assert(
      relocatedEdit.notes?.[0]?.note === "更新后重新定位" &&
        relocatedEdit.notes?.[0]?.start === 10 &&
        relocatedEdit.notes?.[0]?.end === 14 &&
        relocatedEdit.notes?.[0]?.text === "beta",
      "重新定位后编辑保存会同时刷新 start/end/text",
    );
    ctx.assert(relocatedEdit.notes?.[1]?.note === "第二条备注", "同块其它备注不受影响");

    const wrap = await ctx.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const refBlock = window.orca.state.blocks[window.__bn.block2];
      const longText = "Long paragraph for wrapping test with several words inside. ".repeat(5);
      const id = await window.orca.commands.invokeEditorCommand(
        "core.editor.insertBlock",
        null,
        refBlock,
        "after",
        [{ t: "t", v: longText }],
      );
      await sleep(500);
      const blockEl = document.querySelector(`.orca-block[data-id="${id}"]`);
      const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
      let tn = null;
      let n;
      while ((n = walker.nextNode())) {
        if ((n.nodeValue ?? "").includes("Long paragraph")) {
          tn = n;
          break;
        }
      }
      const range = document.createRange();
      range.setStart(tn, 20);
      range.setEnd(tn, 170);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      await sleep(400);
      const btn = document.querySelector(".orca-editor-toolbar button i.ti-note")?.closest("button");
      if (!btn) return { error: "no toolbar button for wrapped selection" };
      btn.click();
      await sleep(450);
      const ta = document.querySelector(".block-notes-textarea");
      if (!ta) return { error: "popup not open for wrapped selection" };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(ta, "跨行备注");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleep(100);
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await sleep(700);
      const blockRect = document.querySelector(`.orca-block[data-id="${id}"]`).getBoundingClientRect();
      const hls = [...document.querySelectorAll(".block-notes-hl")]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.top >= blockRect.top - 2 && r.bottom <= blockRect.bottom + 2);
      const tops = new Set(hls.map((r) => Math.round(r.top)));
      const notes = window.orca.state.blocks[id]?.properties?.find((p) => p.name === "notes")?.value;
      return {
        notes: notes == null ? null : JSON.parse(JSON.stringify(notes)),
        hlCount: hls.length,
        lineCount: tops.size,
        popupClosed: !document.querySelector(".block-notes-popup"),
      };
    });
    ctx.assert(wrap.notes?.[0]?.note === "跨行备注" && wrap.notes?.[0]?.start === 20 && wrap.notes?.[0]?.end === 170, "跨行长选区备注保存正确");
    ctx.assert(wrap.popupClosed, "跨行备注保存后弹窗关闭");
    ctx.assert(wrap.hlCount >= 2 && wrap.lineCount >= 2, `跨行文字按行渲染多个高亮矩形（rect=${wrap.hlCount}, lines=${wrap.lineCount}）`);
  },

  async disabled(ctx) {
    const info = await ctx.evaluate(() => {
      const block = window.orca.state.blocks[window.__bn?.blockId];
      const notes = block?.properties?.find((p) => p.name === "notes")?.value;
      return {
        enabled: window.orca.state.plugins["block-notes"]?.enabled === true,
        layer: !!document.getElementById("block-notes-root"),
        overlays: document.querySelectorAll(".block-notes-hl, .block-notes-tooltip, .block-notes-popup").length,
        cmd: !!window.orca.state.commands["block-notes.addNote"],
        toolbar: !!window.orca.state.toolbarButtons["block-notes.noteButton"],
        cssRole: [...document.querySelectorAll("style[data-role]")].some(
          (e) => e.getAttribute("data-role") === "block-notes-style",
        ),
        notesKept: Array.isArray(notes) ? notes.length : 0,
      };
    });
    ctx.assert(!info.enabled, "停用后 orca.state.plugins[block-notes].enabled 为 false");
    ctx.assert(!info.layer, "停用后移除 #block-notes-root 图层 DOM");
    ctx.assert(info.overlays === 0, "停用后无高亮/浮层残留");
    ctx.assert(!info.cmd && !info.toolbar, "停用后命令与工具条按钮已注销");
    ctx.assert(!info.cssRole, "停用后 block-notes-style 样式已移除");
    ctx.assert(info.notesKept === 2, "停用插件不删除块上的备注数据");
  },

  async reenabled(ctx) {
    const info = await ctx.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 600));
      const block = window.orca.state.blocks[window.__bn?.blockId];
      const notes = block?.properties?.find((p) => p.name === "notes")?.value;
      return {
        enabled: window.orca.state.plugins["block-notes"]?.enabled === true,
        cmd: !!window.orca.state.commands["block-notes.addNote"],
        toolbar: !!window.orca.state.toolbarButtons["block-notes.noteButton"],
        layer: !!document.getElementById("block-notes-root"),
        highlights: document.querySelectorAll(".block-notes-hl").length,
        notes: Array.isArray(notes) ? notes.length : 0,
      };
    });
    ctx.assert(info.enabled, "再次启用后插件处于 enabled");
    ctx.assert(info.cmd && info.toolbar, "再次启用后命令与工具条按钮重新注册");
    ctx.assert(info.layer, "再次启用后图层重新挂载");
    ctx.assert(info.highlights >= 2, "再次启用后已有备注重新高亮");
    ctx.assert(info.notes === 2, "再次启用后备注数据仍在");
  },
};
