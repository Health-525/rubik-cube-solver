/**
 * 把 AI 的回复渲染成安全的 HTML：只用 createElement / textContent，
 * 不拼 innerHTML，所以模型输出里的标签不会被执行。
 *
 * 只支持讲解够用的几种写法：标题、无序/有序列表、代码块、粗体、行内代码、段落。
 */

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`)/g;

function appendInline(parent: HTMLElement, text: string): void {
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const start = match.index ?? 0;
    if (start > last) parent.appendChild(document.createTextNode(text.slice(last, start)));
    const token = match[0];
    if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    }
    last = start + token.length;
  }
  if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*```/;

function isBlockStart(line: string): boolean {
  return line.trim() === '' || HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || FENCE.test(line);
}

function appendParagraph(parent: HTMLElement, lines: string[]): void {
  const p = document.createElement('p');
  lines.forEach((line, index) => {
    if (index > 0) p.appendChild(document.createElement('br'));
    appendInline(p, line.trim());
  });
  parent.appendChild(p);
}

export function renderReply(container: HTMLElement, text: string): void {
  container.textContent = '';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (FENCE.test(line)) {
      const code = document.createElement('code');
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // 跳过收尾的 ```
      code.textContent = body.join('\n');
      const pre = document.createElement('pre');
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length <= 2 ? 'h3' : 'h4';
      const el = document.createElement(level);
      appendInline(el, heading[2]);
      container.appendChild(el);
      i++;
      continue;
    }

    if (BULLET.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length) {
        const item = BULLET.exec(lines[i]);
        if (!item) break;
        const li = document.createElement('li');
        appendInline(li, item[1]);
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    if (ORDERED.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length) {
        const item = ORDERED.exec(lines[i]);
        if (!item) break;
        const li = document.createElement('li');
        appendInline(li, item[1]);
        ol.appendChild(li);
        i++;
      }
      container.appendChild(ol);
      continue;
    }

    if (line.trim() === '') {
      i++;
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i++;
    }
    appendParagraph(container, paragraph);
  }
}
