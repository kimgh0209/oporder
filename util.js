export const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
export const today = () => ymd(new Date());
export const shift = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
export const stamp = d => ymd(d) + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");

export function status(o) {
  const t = today();
  if (o.closed || (o.end && o.end < t)) return ["end", "종료"];
  if (o.start && o.start > t) return ["soon", "예정"];
  return ["live", "진행중"];
}

// 글자는 항상 텍스트로 넣어 화면에 코드가 실행되지 않게 합니다.
export function h(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k !== "value" && v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...children.flat().filter(c => c != null && c !== false));
  if (attrs && attrs.value != null) e.value = attrs.value;
  return e;
}

export function toCSV(rows) {
  const cell = v => {
    v = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
    return '"' + v.replace(/"/g, '""') + '"';
  };
  return "﻿" + rows.map(r => r.map(cell).join(",")).join("\r\n");
}

// 사진을 줄여 저장 한도(문서 1개당 약 1MB)에 맞춥니다.
export function shrink(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      let side = 1600, quality = 0.8, out;
      do {
        const k = Math.min(1, side / Math.max(img.width, img.height)), c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL("image/jpeg", quality);
        side = Math.round(side * 0.85); quality = Math.max(0.5, quality - 0.05);
      } while (out.length > 900000 && side > 400);
      URL.revokeObjectURL(url); resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image")); };
    img.src = url;
  });
}
