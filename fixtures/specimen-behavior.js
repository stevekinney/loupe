// Interactive behavior for the catalog's live specimens, exported from the UI Defect Catalog page.
(function () {
  const P = {
    check: 'M20 6 9 17l-5-5', x: 'M18 6 6 18M6 6l12 12', bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
    refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5', copy: 'M9 9h11v11H9zM5 15V4h11', flag: 'M5 21V4h12l-2 4 2 4H5',
    trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5', chev: 'M9 6l6 6-6 6',
    menu: 'M4 6h16M4 12h16M4 18h16', info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01', warn: 'M12 3 2 21h20L12 3zM12 10v4M12 18h.01',
    pencil: 'M4 20h4L19 9l-4-4L4 16v4', more: 'M5 12h.01M12 12h.01M19 12h.01', inbox: 'M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z',
    file: 'M14 3H6v18h12V7zM14 3v4h4', down: 'M12 4v12M6 10l6 6 6-6M4 20h16', lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
    vol: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12', mute: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
    heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01'
  };
  const I = (n, s) => `<svg class="ux-i" viewBox="0 0 24 24" aria-hidden="true"${s ? ` style="font-size:${s}px"` : ''}><path d="${P[n]}"/></svg>`;
  const main = document.getElementById('specimens');
  // Live specimens
  const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v);
  main.addEventListener('input', e => {
    const t = e.target;
    if (t.classList.contains('ux-v-eager')) { const ok = emailOk(t.value); t.classList.toggle('ux-bad-in', !ok); t.parentElement.querySelector('[data-err]').hidden = ok; }
    if (t.classList.contains('ux-v-blur') && t.classList.contains('ux-bad-in') && emailOk(t.value)) { t.classList.remove('ux-bad-in'); t.parentElement.querySelector('[data-err]').hidden = true; t.parentElement.querySelector('[data-hint]').hidden = false; }
  });
  main.addEventListener('focusout', e => {
    const t = e.target;
    if (t.classList && t.classList.contains('ux-v-blur')) { const bad = t.value && !emailOk(t.value); t.classList.toggle('ux-bad-in', !!bad); t.parentElement.querySelector('[data-err]').hidden = !bad; t.parentElement.querySelector('[data-hint]').hidden = !!bad; }
  });
  main.addEventListener('paste', e => {
    if (e.target.dataset && e.target.dataset.act === 'nopaste') { e.preventDefault(); const o = e.target.parentElement.querySelector('[data-out]'); o.hidden = false; }
  });
  // Focus readouts: a stage with [data-focus] reports where keyboard focus is.
  const focusName = el => el.dataset.name || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 40) || el.tagName.toLowerCase();
  const report = stage => setTimeout(() => {
    const fr = stage.querySelector('[data-focus]'); if (!fr) return;
    const a = document.activeElement;
    fr.textContent = stage.contains(a) ? 'Focus: ' + focusName(a) : (!a || a === document.body) ? 'Focus: lost, back at the top of the page' : 'Focus: not in this card';
    fr.style.color = /lost|unnamed|invisible|nowhere/.test(fr.textContent) ? 'var(--st-danger)' : '';
  }, 0);
  main.addEventListener('focusin', e => { const st = e.target.closest('.ux-st'); if (st && st.querySelector('[data-focus]')) report(st); });
  main.addEventListener('focusout', e => { const st = e.target.closest('.ux-st'); if (st && st.querySelector('[data-focus]')) report(st); });
  main.addEventListener('keydown', e => {
    const t = e.target; if (e.key !== 'Enter' || !t.dataset || !t.dataset.ac) return;
    e.preventDefault();
    const q = t.dataset.ac === 'bad' ? 'Reports' : t.value;
    if (t.dataset.ac === 'bad') t.value = q;
    const out = t.closest('.ux-st').querySelector('[data-out]');
    out.textContent = `Searched for “${q}”`; out.style.color = t.dataset.ac === 'bad' ? 'var(--st-danger)' : 'var(--st-ok)';
  });
  main.addEventListener('submit', e => { if (e.target.matches('[data-noform]')) e.preventDefault(); });

  // Undo specimen state lives on its container.
  const undoRender = box => {
    const s = JSON.parse(box.dataset.state);
    box.innerHTML = s.items.map(n => `<div class="ux-row" style="justify-content:space-between;flex-wrap:nowrap;border-bottom:1px solid var(--st-line);padding-bottom:4px"><span>${n}</span>${n === 'Invoices' && !s.done ? '<button type="button" class="ux-btn ux-s" data-act="undo-rm" style="padding:2px 8px">Remove</button>' : ''}</div>`).join('')
      + (s.removed && !s.done ? '<div class="ux-row"><span class="ux-sm">Invoices removed.</span><button type="button" class="ux-linkbtn" data-act="undo-undo">Undo</button></div>' : '')
      + (s.done ? '<button type="button" class="ux-linkbtn" data-act="undo-reset" style="align-self:flex-start">Reset</button>' : '');
  };
  const undoStart = box => { box.dataset.state = JSON.stringify({ items: ['Quarterly report', 'Invoices', 'Receipts'] }); undoRender(box); };
  main.querySelectorAll('[data-undo]').forEach(undoStart);

  main.addEventListener('click', e => {
    const lab = e.target.closest('.ux-st label[for]');
    if (lab && lab.closest('.ux-st').querySelector('[data-focus]')) {
      const st = lab.closest('.ux-st');
      setTimeout(() => { if (!st.contains(document.activeElement)) { const fr = st.querySelector('[data-focus]'); fr.textContent = 'Focus: nowhere. The label points at nothing.'; fr.style.color = 'var(--st-danger)'; } }, 0);
    }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act, stage = b.closest('.ux-st'), out = stage && stage.querySelector('[data-out]');
    if (act === 'pay-bad') {
      const n = (+b.dataset.n || 0) + 1; b.dataset.n = n;
      out.textContent = n === 1 ? 'Charged 1 time' : `Charged ${n} times`;
      out.style.color = n > 1 ? 'var(--st-danger)' : '';
    } else if (act === 'pay-good' && !b.disabled) {
      b.disabled = true; b.innerHTML = '<span class="ux-spin ux-small"></span>Processing…'; out.textContent = 'Button locked while the charge runs';
      setTimeout(() => { b.innerHTML = `${I('check')}Paid`; out.textContent = 'Charged once'; out.style.color = 'var(--st-ok)'; }, 1400);
      setTimeout(() => { b.disabled = false; b.textContent = 'Pay $48.00'; out.textContent = 'Click a few times'; out.style.color = ''; }, 3400);
    } else if (act === 'load') {
      const on = stage.classList.toggle('ux-loaded'); b.textContent = on ? 'Reset' : 'Simulate load';
    } else if (act === 'bd-bad' || act === 'bd-good') {
      if (e.target !== b) return;
      if (act === 'bd-bad') { b.querySelector('[data-dlg]').hidden = true; b.querySelector('[data-gone]').hidden = false; }
      else b.querySelector('[data-out]').hidden = false;
    } else if (act === 'bd-reopen') {
      const d = b.closest('[data-act="bd-bad"]'); d.querySelector('[data-dlg]').hidden = false; d.querySelector('[data-gone]').hidden = true;
    } else if (act === 'reveal') {
      const inp = b.parentElement.querySelector('input'); const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show';
    } else if (act === 'dlg-open') {
      const d = stage.querySelector('[data-dlg]'); d.hidden = false; d.querySelector('button').focus(); report(stage);
    } else if (act === 'dlg-close-bad' || act === 'dlg-close-good') {
      stage.querySelector('[data-dlg]').hidden = true;
      if (act === 'dlg-close-good') stage.querySelector('[data-act="dlg-open"]').focus(); else b.blur();
      report(stage);
    } else if (act === 'flt-bad' || act === 'flt-good') {
      const on = b.getAttribute('aria-pressed') !== 'true';
      stage.querySelector('[data-list]').textContent = on ? 'Atlas, Cobalt' : 'Atlas, Beacon, Cobalt';
      if (act === 'flt-bad') { const nb = b.cloneNode(true); nb.setAttribute('aria-pressed', String(on)); b.replaceWith(nb); }
      else b.setAttribute('aria-pressed', String(on));
      report(stage);
    } else if (act === 'aux') {
      if (b.type === 'submit') {
        e.preventDefault();
        const posted = b.textContent.trim() === 'Post';
        out.textContent = posted ? 'Posted, as intended.' : 'Submitted! The half-written post went out.';
        out.style.color = posted ? '' : 'var(--st-danger)';
      } else { out.textContent = 'Tips: **bold**, _italic_, - for lists'; out.style.color = ''; }
    } else if (act === 'race-bad' || act === 'race-good') {
      const q = stage.querySelector('[data-q]');
      const R = { re: 'Results for “re”: Refunds, Returns, Recent orders', rep: 'Results for “rep”: Reports, Repeat orders' };
      const send = (term, ms) => {
        const id = (+stage.dataset.seq || 0) + 1; stage.dataset.seq = id; q.textContent = term;
        setTimeout(() => {
          if (act === 'race-good' && id !== +stage.dataset.seq) return;
          out.textContent = R[term]; out.style.color = term === 're' ? 'var(--st-danger)' : '';
        }, ms);
      };
      out.textContent = 'Searching…'; out.style.color = '';
      send('re', 1300); setTimeout(() => send('rep', 300), 200);
    } else if (act === 'save-bad' || act === 'save-good') {
      const srv = stage.querySelector('[data-srv]'); srv.textContent = '';
      out.textContent = act === 'save-bad' ? '✓ Saved' : 'Saving…'; out.style.color = act === 'save-bad' ? 'var(--st-ok)' : '';
      setTimeout(() => {
        srv.textContent = 'Server: 503, the save failed';
        if (act === 'save-good') { out.textContent = 'Couldn\'t save. Your changes are still here.'; out.style.color = 'var(--st-danger)'; }
      }, 900);
    } else if (act === 'undo-rm' || act === 'undo-undo' || act === 'undo-reset') {
      const box = b.closest('[data-undo]');
      if (act === 'undo-reset') { undoStart(box); return; }
      const s = JSON.parse(box.dataset.state);
      if (act === 'undo-rm') { const i = s.items.indexOf('Invoices'); s.items.splice(i, 1); s.removed = { name: 'Invoices', i }; }
      else { s.items.splice(s.removed.i, 0, box.dataset.undo === 'bad' ? s.items[0] : s.removed.name); s.done = true; }
      box.dataset.state = JSON.stringify(s); undoRender(box);
    } else if (act === 'leave-bad' || act === 'leave-good') {
      const inp = stage.querySelector('input[data-orig]');
      if (inp.value === inp.dataset.orig) { out.textContent = 'Nothing to lose yet. Edit the title first.'; out.style.color = ''; return; }
      if (act === 'leave-bad') { const lost = inp.value; inp.value = inp.dataset.orig; out.textContent = `Back on the list. “${lost}” is gone.`; out.style.color = 'var(--st-danger)'; }
      else { out.style.color = ''; out.innerHTML = 'Discard your changes? <button type="button" class="ux-linkbtn" data-act="leave-keep">Keep editing</button> <button type="button" class="ux-linkbtn" data-act="leave-discard">Discard</button>'; }
    } else if (act === 'leave-keep') {
      out.textContent = 'Still editing.'; stage.querySelector('input[data-orig]').focus();
    } else if (act === 'leave-discard') {
      const inp = stage.querySelector('input[data-orig]'); inp.value = inp.dataset.orig; out.textContent = 'Changes discarded, at your request.';
    } else if (act === 'cnt-bad' || act === 'cnt-good') {
      const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on));
      stage.querySelector('[data-list]').textContent = on ? 'INV-102 (unpaid)' : 'INV-101 (paid), INV-102 (unpaid), INV-103 (paid)';
      const c = stage.querySelector('[data-count]');
      if (act === 'cnt-good') c.textContent = on ? '1 result' : '3 results';
      b.textContent = on ? 'Show all' : 'Unpaid only';
    } else if (act === 'err-bad' || act === 'err-good') {
      out.textContent = 'Showing 3 comments';
      if (act === 'err-bad') stage.querySelector('[data-err]').hidden = true;
    } else if (act === 'pub') {
      out.textContent = 'Published, with no title.'; out.style.color = 'var(--st-danger)';
    } else if (act === 'sort-bad' || act === 'sort-good') {
      const v = [25, 9, 100, 10, 2];
      out.textContent = (act === 'sort-bad' ? v.map(String).sort() : v.sort((x, y) => x - y)).join(', ');
      out.style.color = act === 'sort-bad' ? 'var(--st-danger)' : 'var(--st-ok)';
    }
  });
})();
