/* Load with defer after BDOC. No dependencies, requests or Cesium hooks. */
(() => {
  'use strict';
  const root = document.body;
  if (root.hasAttribute('data-kgs-console')) return;
  const get = selector => document.querySelector(selector);
  const header = get('.tb');
  if (!header || !get('#lp')) return;
  root.setAttribute('data-kgs-console','');
  const undo = [];
  function style(node,key,value) {
    if (!node) return;
    const previous = node.style.getPropertyValue(key);
    node.style.setProperty(key,value);
    undo.push(() => {
      if (node.style.getPropertyValue(key) === value)
        node.style.setProperty(key,previous);
    });
  }
  const button = get('#battleBtn');
  style(button,'margin','0px');
  style(button,'padding','var(--bd-1) var(--bd-2)');
  style(button,'background','var(--bd-panel)');
  style(button,'color','var(--bd-text)');
  style(button,'border','var(--bd-frame)');
  const gap = () => {
    const px = parseFloat(getComputedStyle(header).rowGap) || 0;
    header.style.setProperty('--kgs-gap',px+'px');
  };
  const resize = new ResizeObserver(gap);
  resize.observe(header);
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'kgs-card';
  card.setAttribute('aria-haspopup','dialog');
  card.innerHTML = `<span class="kgs-flex kgs-label">Source health <span>↗</span></span>
  <span class="kgs-flex" data-main><strong>—</strong><span>Awaiting data</span></span>
  <span class="kgs-meter" aria-hidden="true"></span>`;
  const sheet = document.createElement('dialog');
  sheet.className = 'kgs-sheet';
  sheet.setAttribute('aria-label','Source health breakdown');
  sheet.innerHTML = `<div class="kgs-flex"><span class="kgs-accent">KGS / SOURCE HEALTH</span>
    <button type="button" aria-label="Close inspector">ESC ×</button></div>
    <div class="kgs-diagram">
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <defs><pattern id="kgs-cells" width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M8 0H0V8" fill="none" stroke="currentColor" opacity=".55"/></pattern></defs>
        <g fill="none" stroke="currentColor">
          <circle cx="110" cy="110" r="98" opacity=".25" stroke-dasharray="2 6"/>
          <ellipse cx="110" cy="110" rx="106" ry="57" transform="rotate(32 110 110)" opacity=".35"/>
          <path d="M110 2v16M110 202v16M2 110h16M202 110h16"/>
          <g transform="rotate(-38 110 110)">
            <path d="M28 110H190M110 98V46" stroke-width="2"/>
            <path d="M6 86h76v48H6zM138 86h76v48h-76z" fill="url(#kgs-cells)"/>
            <path d="M44 86v48M176 86v48M6 110h76M138 110h76"/>
            <g stroke="var(--bd-text)">
              <path d="M86 89l12-9h36v47l-12 11H86z" fill="var(--bd-panel)"/>
              <path d="M86 89h36l12-9M122 89v49M90 94h27v38H90zM94 100h19m-19 6h19m-19 6h19"/>
              <path d="M79 146Q110 179 141 146Z" fill="var(--bd-panel)"/>
              <ellipse cx="110" cy="146" rx="31" ry="10" fill="var(--bd-panel)"/>
              <path d="M79 146l31-19 31 19M110 127v19M106 55h8v25h-8z"/>
            </g>
          </g>
        </g>
      </svg>
      <div data-rows></div>
    </div><p data-note></p>`;
  root.append(sheet);
  card.onclick = () => sheet.showModal();
  sheet.querySelector('button').onclick = () => sheet.close();
  const states = [
    ['Live','good'],['Stale','warn'],['Down','alert'],['Idle','dim'],['Not pulled yet','text']
  ];
  const meter = card.querySelector('.kgs-meter');
  const rows = sheet.querySelector('[data-rows]');
  const note = sheet.querySelector('[data-note]');
  let previous;
  function render(text) {
    if (text === previous) return;
    previous = text;
    const counts = states.map(([label]) => {
      const match = text.match(new RegExp('(?:^|[^0-9.,])([0-9]+)\\s+'+label+'\\b','i'));
      return match ? Number(match[1]) : null;
    });
    const complete = counts.every(Number.isSafeInteger);
    const total = counts.reduce((a,b)=>a+(b||0),0);
    card.querySelector('strong').textContent = counts[0] === null ? '—' : counts[0]+' live';
    card.querySelector('[data-main] span').textContent = complete ? total+' listed' : 'Partial data';
    note.textContent = complete ? 'From the BDOC Feeds panel. The satellite is illustrative.' :
      'Incomplete feed summary. A dash means the count was not reported.';
    meter.replaceChildren();
    rows.replaceChildren();
    states.forEach(([label,token],i)=>{
      const row = document.createElement('div');
      row.className='kgs-flex kgs-row';
      const color='var(--bd-'+token+')';
      row.style.setProperty('--kgs-status',color);
      const n=document.createElement('b');
      n.textContent=counts[i] ?? '—';
      row.append(label,n);
      rows.append(row);
      if (complete && counts[i]) {
        const segment=document.createElement('i');
        segment.style.setProperty('--kgs-count',counts[i]);
        segment.style.setProperty('--kgs-status',color);
        meter.append(segment);
      }
    });
  }
  let source, gauge;
  const refresh = () => render(source?.querySelector('.fdh-strip')?.textContent || '');
  const feed = new MutationObserver(refresh);
  function attach() {
    const messages=get('#rp #am');
    if (messages && card.nextElementSibling!==messages) messages.before(card);
    const next=get('#fdHealth');
    if (next!==source) {
      feed.disconnect();
      source=next;
      if (source) feed.observe(source,{subtree:true,childList:true,characterData:true});
      refresh();
    }
    const widget=get('#gtaWidget');
    if (widget && widget!==gauge) {
      gauge=widget;
      // Respect custom placement, touch layout and subsequent native drag.
      if (widget.style.bottom==='12px' && !widget.style.top)
        style(widget,'bottom','max(12px, var(--kgs-foot))');
    }
  }
  const mounts = new MutationObserver(attach);
  for (const node of [root,get('#lp .lp-b'),get('#rp')])
    if (node) mounts.observe(node,{childList:true});
  attach();
  window.KGSConsole = {
    destroy() {
      mounts.disconnect();feed.disconnect();resize.disconnect();
      card.remove();sheet.remove();
      undo.reverse().forEach(fn=>fn());
      header.style.removeProperty('--kgs-gap');
      root.removeAttribute('data-kgs-console');
      delete window.KGSConsole;
    }
  };
})();
