/************* CONFIG *************/
const TXT_URL = 'fretes.txt';     // arquivo de fretes
const MARKET_CSV = 'market.csv';  // opcional; ver exemplo ao final
const POLL_MS = 300000;           // 5 min

// ====== CHAVES DAS APIS (opcional) ======
// Brent (FRED — estável e com CORS liberado)
const FRED_API_KEY = '44f82457aae95a0065dd68ccbf29744c'; // << coloque sua chave do FRED aqui (ou deixe vazio e use market.csv)

// PP (Commodities-API — use sua própria conta)
const COMMODITIES_API_KEY = ''; // << coloque sua chave aqui (ou deixe vazio e use market.csv)

/************* ESTADO + HELPERS *************/
let DATA = [];           // {ano, mesNum, mesLabel, valor, modal?}
let lastHash = '';
let HAS_MODAL = false;

const fmt2  = v => v.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const money = v => (v==null||isNaN(v)) ? '—' : 'US$ ' + fmt2(v);
const ym = (y, m) => ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'][m-1] + ` de ${y}`;
const nowStr = () => { const d=new Date(), p=n=>String(n).padStart(2,'0'); return `${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`; };

function cssVars(){
  const rs = getComputedStyle(document.documentElement);
  return {
    text:  rs.getPropertyValue('--text').trim(),
    grid:  rs.getPropertyValue('--grid').trim(),
    brand: rs.getPropertyValue('--brand').trim(),
    brand2: rs.getPropertyValue('--brand-2').trim(),
    panel: rs.getPropertyValue('--panel').trim(),
    panel2: rs.getPropertyValue('--panel-2').trim()
  };
}

function simpleHash(str){ let h=0,i=0; while(i<str.length){ h=((h<<5)-h)+str.charCodeAt(i++)|0; } return h.toString(); }
async function fetchTextSafe(url){
  try{
    const res = await fetch(url + `?_=${Date.now()}`, {cache:'no-store', headers:{'pragma':'no-cache','cache-control':'no-cache'}});
    if(!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  }catch(e){
    console.error('fetchTextSafe erro:', e);
    return null;
  }
}
function cleanInputText(text){
  return String(text || '')
    .replace(/^\uFEFF/, '') .replace(/\r\n/g, '\n') .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+\n/g, '\n').trim();
}
function normalizeModalRaw(s){
  return String(s || '').replace(/[’´`]/g, "'").replace(/\s+/g, ' ').trim().toUpperCase();
}

/************* PARSER DO TXT (novo e antigo) *************/
const MONTHS_MAP = {
  JANEIRO:1, FEVEREIRO:2, MARCO:3, 'MARÇO':3, ABRIL:4, MAIO:5, JUNHO:6,
  JULHO:7, AGOSTO:8, SETEMBRO:9, OUTUBRO:10, NOVEMBRO:11, DEZEMBRO:12,
  JAN:1, FEV:2, MAR:3, ABR:4, MAI:5, JUN:6, JUL:7, AGO:8, SET:9, OUT:10, NOV:11, DEZ:12
};
const norm = s => String(s||'').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');

function detectDelimiter(headerLine){
  if (headerLine.includes(';')) return ';';
  if (headerLine.includes('\t')) return '\t';
  if (headerLine.includes(',')) return ',';
  return ';';
}
function parseNumberBR(raw){
  if (raw==null) return NaN;
  if (typeof raw === 'number') return raw;
  const s = String(raw).replace(/[^\d.,\-]/g,'').trim();
  if(!s) return NaN;
  const n = Number(s.replace(/\./g,'').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/* Formato NOVO: ANO;MES;MODAL;VALOR;[ORIGEM];[DESTINO] */
function parseTxtNew(text){
  text = cleanInputText(text);
  const lines = text.split('\n').filter(l => l != null);
  if(lines.length <= 1) return [];

  const hdrRaw = lines[0].trim();
  let delim = detectDelimiter(hdrRaw);
  let header = hdrRaw.split(delim).map(h => norm(h.trim()));

  if (header.length < 4) {
    const tries = [';', '\t', ','];
    for (const d of tries){
      const h2 = hdrRaw.split(d).map(h => norm(h.trim()));
      if (h2.length >= 4){ delim = d; header = h2; break; }
    }
  }

  const idx = { ANO: header.indexOf('ANO'), MES: header.indexOf('MES'), MODAL: header.indexOf('MODAL'), VALOR: header.indexOf('VALOR') };
  if (idx.ANO < 0 || idx.MES < 0 || idx.VALOR < 0) return [];

  const out = [];
  for (let i=1; i<lines.length; i++){
    const ln = lines[i]; if (!ln || !ln.trim()) continue;
    const cols = ln.split(delim).map(c => (c ?? '').trim());
    const ano = +cols[idx.ANO];
    const mesTok = norm(cols[idx.MES]); const mesNum = MONTHS_MAP[mesTok] || 0;
    const valor = parseNumberBR(cols[idx.VALOR]);
    const rawModal = (idx.MODAL >= 0 ? cols[idx.MODAL] : null);
    const modal = rawModal != null ? normalizeModalRaw(rawModal) : null;
    if(Number.isFinite(valor) && ano && mesNum) out.push({ ano, mesNum, mesLabel: ym(ano, mesNum), valor, modal });
  }
  return out;
}

/* Formato ANTIGO: Data;Origem;Destino;Valor */
function parseTxtOld(text){
  text = cleanInputText(text);
  const lines = text.split('\n').filter(l => l != null);
  if(lines.length <= 1) return [];

  const hdrRaw = lines[0].trim();
  let delim = detectDelimiter(hdrRaw);
  let header = hdrRaw.split(delim).map(h => h.trim().toLowerCase());

  if (header.length < 2) {
    const tries = [';', '\t', ','];
    for (const d of tries){
      const h2 = hdrRaw.split(d).map(h => h.trim().toLowerCase());
      if (h2.length >= 2){ delim = d; header = h2; break; }
    }
  }

  const idxValor = header.findIndex(h=> /valor|pre[çc]o|frete/.test(h));
  const idxData  = header.findIndex(h=> /(data|date)/.test(h));
  if (idxValor<0 || idxData<0) return [];

  const out = [];
  for (let i=1; i<lines.length; i++){
    const ln = lines[i]; if (!ln || !ln.trim()) continue;
    const cols = ln.split(delim).map(c => (c ?? '').trim());
    const valor = parseNumberBR(cols[idxValor]);
    const data = cols[idxData] || '';
    const m = data.replace(/\s+/g,' ').trim().match(/^([A-Za-zÀ-ÿ]+)\s+de\s+(20\d{2})$/i);
    if (!m || !Number.isFinite(valor)) continue;
    const mesNum = MONTHS_MAP[norm(m[1])] || 0; const ano = +m[2];
    if (ano && mesNum) out.push({ ano, mesNum, mesLabel: ym(ano, mesNum), valor, modal: null });
  }
  return out;
}

/************* LAYOUT / GRÁFICOS *************/
function layoutBaseCommon(height=280){
  const v = cssVars();
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';

  const hoverBg   = theme === 'dark'
    ? 'rgba(11, 25, 41, 0.92)'
    : 'rgba(255, 255, 255, 0.96)';
  const hoverBord = theme === 'dark'
    ? 'rgba(71, 176, 235, 0.9)'
    : 'rgba(37, 99, 235, 0.85)';

  return {
    margin:{ t:10, l:70, r:30, b:90 },
    paper_bgcolor:'rgba(0,0,0,0)', plot_bgcolor:'rgba(0,0,0,0)',
    font:{ color:v.text, family:'Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif' },
    height,
    xaxis:{ showgrid:false, zeroline:false, tickfont:{size:10}, tickangle:45, automargin:true, type:'category' },
    yaxis:{ showgrid:true, gridcolor:v.grid, zeroline:false, tickfont:{size:11}, tickprefix:'US$ ', separatethousands:true, automargin:true },
    hoverlabel:{
      bgcolor: hoverBg,
      bordercolor: hoverBord,
      font:{color:v.text}
    }
  };
}

function showEmpty(elId, msg='Sem dados para exibir'){
  const el = document.getElementById(elId); if(!el) return;
  try{ Plotly.purge(elId); }catch(e){}
  el.style.minHeight='280px';
  el.innerHTML=`<div style="display:flex;align-items:center;justify-content:center;height:100%;min-height:200px;opacity:.7">${msg}</div>`;
}
function ensureContainer(id,h=280){ const el=document.getElementById(id); if(!el) return null; el.style.minHeight=h+'px'; el.style.height=h+'px'; el.style.position='relative'; el.style.width='100%'; return el; }

/* ========= GRÁFICO PRINCIPAL COM "PLAQUINHAS" E HOVER CUSTOM ========= */
function drawLine(sub){
  const key = r => `${r.ano}-${String(r.mesNum).padStart(2,'0')}`;
  const agg = {};

  sub.forEach(r => {
    const k = key(r);
    if (!agg[k]) {
      agg[k] = { sum: 0, c: 0, ano: r.ano, mes: r.mesNum };
    }
    agg[k].sum += r.valor;
    agg[k].c++;
  });

  const arr = Object.keys(agg)
    .sort()
    .map(k => ({
      ano: agg[k].ano,
      mes: agg[k].mes,
      y:   agg[k].sum / agg[k].c,
      count: agg[k].c
    }));

  if (!arr.length) {
    showEmpty('chart-line','Sem dados no período selecionado');
    return;
  }

  const MESES_PT = ['jan.','fev.','mar.','abr.','mai.','jun.','jul.','ago.','set.','out.','nov.','dez.'];
  const x = arr.map(d => `${MESES_PT[d.mes-1]} de ${d.ano}`);
  const y = arr.map(d => d.y);
  const counts = arr.map(d => d.count);

  let idxMax = 0, idxMin = 0;
  y.forEach((v,i) => {
    if (v > y[idxMax]) idxMax = i;
    if (v < y[idxMin]) idxMin = i;
  });

  const TARGET_LABELS = 14; // quantidade aproximada de plaquinhas visíveis
  const step = Math.max(1, Math.ceil(x.length / TARGET_LABELS));
  const mustShow = new Set([idxMax, idxMin, x.length - 1]);

  const v = cssVars();

  // ====== TEXTO DO HOVER (valor + % vs mês anterior) ======
  const hoverText = y.map((val, i) => {
    const valorStr = 'US$ ' + val.toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

    let base = `${x[i]}<br><b>${valorStr}</b><br>Registros: ${counts[i]}`;

    if (i === 0 || !Number.isFinite(y[i-1]) || y[i-1] === 0) {
      return base + `<br>Variação vs mês anterior: —`;
    }

    const prev = y[i-1];
    const pct = ((val - prev) / prev) * 100;
    const dirSymbol = pct > 0 ? '↑' : (pct < 0 ? '↓' : '→');
    const pctAbsStr = Math.abs(pct).toLocaleString('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1
    });

    // >>> AQUI inverti as cores: sobe = vermelho, cai = verde <<<
    const color = pct > 0
      ? '#ef4444'   // subiu = vermelho
      : (pct < 0
          ? '#22c55e' // caiu = verde
          : (v.text || '#e6edf5'));

    return `${base}<br>Variação vs mês anterior: <span style="color:${color}">${dirSymbol} ${pctAbsStr}%</span>`;
  });

  // ====== TRACE PRINCIPAL (linha + marcadores, hover usando hoverText) ======
  const trace = {
    type: 'scatter',
    mode: 'lines+markers',
    x,
    y,
    text: hoverText,
    line: {
      shape: 'spline',
      smoothing: 0.6,
      color: v.brand,
      width: 3
    },
    marker: {
      size: 7,
      color: v.brand2,
      line: { width: 1.5, color: '#fff' }
    },
    fill: 'tozeroy',
    fillcolor: 'rgba(117,208,255,0.14)',
    hovertemplate: '%{text}<extra></extra>',
    cliponaxis: false
  };

  // ====== PLAQUINHAS (annotations) ======
  const annotations = [];
  y.forEach((val, i) => {
    const show = (i % step === 0) || mustShow.has(i);
    if (!show) return;

    const rounded = Math.round(val);
    const label = 'US$ ' + rounded.toLocaleString('pt-BR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    });

    annotations.push({
      x: x[i],
      y: y[i],
      xref: 'x',
      yref: 'y',
      showarrow: false,
      text: `<b>${label}</b>`,
      align: 'center',
      bgcolor: v.panel2 || v.panel,
      bordercolor: v.brand2 || v.brand,
      borderwidth: 1.5,
      borderpad: 6,
      yshift: 18,
      opacity: 0.96,
      font: {
        size: 11,
        color: v.text,
        family: 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif'
      }
    });
  });

  const minY = Math.min(...y);
  const maxY = Math.max(...y);
  const pad = Math.max(200, maxY * 0.08);

  const layout = layoutBaseCommon(380);
  layout.xaxis = {
    ...layout.xaxis,
    tickvals: x,
    ticktext: x,
    tickangle: 45,
    categoryorder: 'array',
    categoryarray: x
  };
  layout.yaxis.range = [Math.max(0, minY - pad), maxY + pad];
  layout.yaxis.dtick = 1000;
  layout.annotations = annotations;

  const el = ensureContainer('chart-line', 380);
  Plotly.newPlot(el, [trace], layout, {
    displayModeBar: false,
    responsive: true
  }).then(() => setTimeout(() => Plotly.Plots.resize(el), 0));
}

function drawYearAverage(sub){
  const map={}; sub.forEach(r=>{ if(!map[r.ano]) map[r.ano]={sum:0,c:0}; map[r.ano].sum+=r.valor; map[r.ano].c++; });
  const rows=Object.keys(map).map(a=>({ano:+a,media:map[a].sum/map[a].c})).sort((a,b)=>a.ano-b.ano);
  if(!rows.length){ showEmpty('chart-year','Sem dados no período selecionado'); return; }
  const x=rows.map(r=>String(r.ano)), y=rows.map(r=>r.media), v=cssVars();
  const trace={type:'bar',x,y,text:y.map(vv=>'US$ '+vv.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})),
    textposition:'outside',cliponaxis:false,marker:{color:v.brand2,line:{color:v.brand,width:1.5}}};
  const layout=layoutBaseCommon(280); layout.bargap=.35;
  layout.xaxis={...layout.xaxis,type:'category',categoryorder:'category ascending',title:{text:'Ano',standoff:10}};
  const maxY=Math.max(...y), safe=Number.isFinite(maxY)?maxY:0;
  layout.yaxis={...layout.yaxis,title:{text:'Preço médio',standoff:40},rangemode:'tozero',range:[0,safe*1.25],tick0:0,dtick:1000,tickformat:',.0f'};
  const el=ensureContainer('chart-year',280);
  Plotly.newPlot(el,[trace],layout,{displayModeBar:false,responsive:true}).then(()=>setTimeout(()=>Plotly.Plots.resize(el),0));
}
function drawCurrentMonthAverage(){
  const id='chart-current'; if(!DATA.length){ showEmpty(id,'Sem dados carregados'); return; }
  const lastKey=DATA.map(d=>`${d.ano}-${String(d.mesNum).padStart(2,'0')}`).sort().pop();
  if(!lastKey){ showEmpty(id,'Sem dados para exibir'); return; }
  const [yy,mm]=lastKey.split('-').map(Number);
  const rows=DATA.filter(d=>d.ano===yy && d.mesNum===mm);
  if(!rows.length){ showEmpty(id,'Sem dados para exibir'); return; }
  const avg=rows.reduce((a,b)=>a+b.valor,0)/rows.length, v=cssVars();
  const trace={type:'indicator',mode:'number',value:avg,number:{prefix:'US$ ',valueformat:',.2f',font:{family:'Inter, sans-serif',size:96,color:v.brand2}},title:{text:''}};
  const layout={margin:{t:40,r:20,b:20,l:20},height:280,paper_bgcolor:'rgba(0,0,0,0)',plot_bgcolor:'rgba(0,0,0,0)',font:{color:v.text,family:'Inter, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif'}};
  const el=ensureContainer(id,280); Plotly.newPlot(el,[trace],layout,{displayModeBar:false,responsive:true}).then(()=>setTimeout(()=>Plotly.Plots.resize(el),0));
}

/************* FILTROS & KPIs *************/
function initFilters(){
  if (!Array.isArray(DATA) || DATA.length === 0) {
    const mesIni = document.getElementById('mesIni');
    const mesFim = document.getElementById('mesFim');
    if (mesIni) mesIni.innerHTML = '';
    if (mesFim) mesFim.innerHTML = '';
    const periodo = document.getElementById('periodo');
    if (periodo) periodo.innerText = '(sem dados)';
    return;
  }

  const ord=(a,b)=> a.ano!==b.ano? a.ano-b.ano : a.mesNum-b.mesNum;
  const sorted=[...DATA].sort(ord);
  const first=sorted[0], last=sorted[sorted.length-1];

  const mesIni=document.getElementById('mesIni');
  const mesFim=document.getElementById('mesFim');
  const range=[];
  for(let y=first.ano;y<=last.ano;y++){
    const s=(y===first.ano?first.mesNum:1), e=(y===last.ano?last.mesNum:12);
    for(let m=s;m<=e;m++) range.push({y,m,label:ym(y,m),key:`${y}-${String(m).padStart(2,'0')}`});
  }
  mesIni.innerHTML=''; mesFim.innerHTML='';
  for(const r of range){
    mesIni.add(new Option(r.label, r.key));
    mesFim.add(new Option(r.label, r.key));
  }
  mesIni.value=range[0].key; mesFim.value=range[range.length-1].key;

  const periodo=document.getElementById('periodo');
  if(periodo) periodo.innerText=`(${range[0].label} - ${range[range.length-1].label})`;

  const modalSel=document.getElementById('modalSelect');
  if(modalSel) modalSel.value='';
}
const inRange=(y,m,y1,m1,y2,m2)=> (y>y1||(y===y1&&m>=m1))&&(y<y2||(y===y2&&m<=m2));
function subset(){
  const [y1,m1]=document.getElementById('mesIni').value.split('-').map(Number);
  const [y2,m2]=document.getElementById('mesFim').value.split('-').map(Number);
  const modalSel=document.getElementById('modalSelect');
  const modalValNorm = modalSel ? normalizeModalRaw(modalSel.value) : '';

  let arr=DATA.filter(d=>inRange(d.ano,d.mesNum,y1,m1,y2,m2));
  if(HAS_MODAL && modalValNorm){
    arr = arr.filter(d => normalizeModalRaw(d.modal) === modalValNorm);
  }
  return arr;
}
function updateKPIs(sub){
  document.getElementById('m-total').innerText=sub.length.toString();
  if(!sub.length){ ['m-media','m-max','m-min','m-media-sub','m-max-sub','m-min-sub'].forEach(id=>document.getElementById(id).innerText='—'); return; }
  const avg=sub.reduce((a,b)=>a+b.valor,0)/sub.length;
  document.getElementById('m-media').innerText=money(avg);
  document.getElementById('m-media-sub').innerText=`Baseado em ${sub.length} registros`;
  const key=r=>`${r.ano}-${String(r.mesNum).padStart(2,'0')}`; const map={};
  sub.forEach(r=>{const k=key(r); if(!map[k]) map[k]={sum:0,c:0,ano:r.ano,mes:r.mesNum}; map[k].sum+=r.valor; map[k].c++;});
  const monthly=Object.values(map).map(o=>({ano:o.ano, mes:o.mes, m:o.sum/o.c}));
  const max=monthly.reduce((p,c)=>c.m>p.m?c:p, monthly[0]);
  const min=monthly.reduce((p,c)=>c.m<p.m?c:p, monthly[0]);
  document.getElementById('m-max').innerText=money(max.m); document.getElementById('m-max-sub').innerText=ym(max.ano,max.mes);
  document.getElementById('m-min').innerText=money(min.m); document.getElementById('m-min-sub').innerText=ym(min.ano,min.mes);
}

/************* MERCADO (USD/BRL, Brent, PP) *************/
function parseMarketCsv(text){
  if (!text) return null;

  const t = cleanInputText(text);
  const lines = t.split('\n').filter(Boolean);
  if (lines.length < 2) return null;

  const headerLine = lines[0];
  const delim = headerLine.includes(';') ? ';' : headerLine.includes('\t') ? '\t' : ',';
  const cols = headerLine.split(delim).map(s => s.trim().toLowerCase());

  const findCol = (regexList) =>
    cols.findIndex(h => regexList.some(r => r.test(h)));

  const idxDate   = findCol([/date/, /data/]);
  const idxUsdBrl = findCol([/usd.?brl/, /d[oó]lar/, /usd/]);
  const idxBrent  = findCol([/brent/, /oil/]);
  const idxPp     = findCol([/\bpp\b/, /polipropileno/]);
  const idxSource = findCol([/source/, /fonte/]);

  const last = lines[lines.length - 1].split(delim).map(s => s.trim());

  const out = {
    date:   idxDate   >= 0 ? last[idxDate] : '',
    usdbrl: idxUsdBrl >= 0 ? parseNumberBR(last[idxUsdBrl]) : NaN,
    brent:  idxBrent  >= 0 ? parseNumberBR(last[idxBrent]) : NaN,
    pp:     idxPp     >= 0 ? parseNumberBR(last[idxPp]) : NaN,
    source: idxSource >= 0 ? last[idxSource] : ''
  };

  console.log('[market.csv] parse:', out);
  return out;
}

async function fetchUSDfromAwesome(){
  const r = await fetch('https://economia.awesomeapi.com.br/json/daily/USD-BRL/1', { cache:'no-store' });
  if(!r.ok) throw new Error('awesomeapi ' + r.status);
  const j = await r.json(); const q=j&&j[0];
  if(!q) throw new Error('awesomeapi vazio');
  const price = Number(q.bid);
  const ts = Number(q.timestamp)*1000;
  const d = new Date(ts);
  const ds = `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
  return { price, date: ds, source: 'awesomeapi' };
}

async function fetchBrentFromFRED(){
  if(!FRED_API_KEY) throw new Error('missing fred key');
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=DCOILBRENTEU&api_key=${encodeURIComponent(FRED_API_KEY)}&file_type=json&sort_order=desc&observation_start=2000-01-01`;
  const r = await fetch(url, { cache: 'no-store' });
  if(!r.ok) throw new Error('fred http '+r.status);
  const j = await r.json();
  const obs = (j.observations||[]).filter(o=>o.value && o.value!=='.');
  if(!obs.length) throw new Error('fred vazio');
  const last = obs[obs.length-1];
  return { price: Number(last.value), date: last.date, source: 'FRED (DCOILBRENTEU)' };
}

async function fetchPPfromCommoditiesAPI(){
  if(!COMMODITIES_API_KEY) throw new Error('missing commodities key');
  const url = `https://api.commodities-api.com/latest?access_key=${encodeURIComponent(COMMODITIES_API_KEY)}&symbols=PP`;
  const r = await fetch(url, { cache:'no-store' });
  if(!r.ok) throw new Error('commodities http '+r.status);
  const j = await r.json();
  const price = j?.data?.rates?.PP ?? j?.data?.PP ?? null;
  const ts = j?.data?.timestamp ?? j?.timestamp ?? null;
  if(price==null) throw new Error('commodities sem PP');
  const dateStr = ts ? new Date(ts*1000).toISOString().slice(0,10) : '';
  return { price: Number(price), date: dateStr, source: 'Commodities-API' };
}

async function fillMarketCards(){
  let csvObj = null;
  try{
    const t = await fetchTextSafe(MARKET_CSV);
    if (t) csvObj = parseMarketCsv(t);
  }catch(e){
    console.error('Erro lendo market.csv:', e);
  }

  // USD/BRL
  try{
    let price, date, src;
    if (csvObj && Number.isFinite(csvObj.usdbrl)) {
      price = csvObj.usdbrl; date = csvObj.date || ''; src = csvObj.source || 'market.csv';
    } else {
      const q = await fetchUSDfromAwesome();
      price = q.price; date = q.date; src = q.source;
    }
    document.getElementById('usd-value').innerText = 'R$ ' + price.toLocaleString('pt-BR',{minimumFractionDigits:4,maximumFractionDigits:4});
    document.getElementById('usd-sub').innerText   = `Fonte: ${src} • ${date}`;
  }catch(e){
    console.error('USD/BRL erro:', e);
    document.getElementById('usd-value').innerText = '—';
    document.getElementById('usd-sub').innerText   = 'Falha ao ler USD/BRL';
  }

  // Brent
  try {
    if (csvObj && Number.isFinite(csvObj.brent)) {
      const price = csvObj.brent;
      const date  = csvObj.date || '';
      const src   = csvObj.source || 'market.csv';

      document.getElementById('brent-value').innerText =
        price.toLocaleString('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });

      document.getElementById('brent-sub').innerText =
        `Fonte: ${src} • ${date}`;
    } else {
      document.getElementById('brent-value').innerText = '—';
      document.getElementById('brent-sub').innerText =
        'Sem dados de Brent no market.csv';
    }
  } catch (e) {
    console.error('Brent erro:', e);
    document.getElementById('brent-value').innerText = '—';
    document.getElementById('brent-sub').innerText =
      'Erro ao ler Brent do market.csv';
  }

  // PP
  try{
    let price, date, src;
    if (COMMODITIES_API_KEY) {
      const p = await fetchPPfromCommoditiesAPI();
      price = p.price; date = p.date; src = p.source;
    } else if (csvObj && Number.isFinite(csvObj.pp)) {
      price = csvObj.pp; date = csvObj.date || ''; src = csvObj.source || 'market.csv';
    } else {
      throw new Error('sem fonte');
    }
    document.getElementById('pp-value').innerText = price.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
    document.getElementById('pp-sub').innerText   = `Fonte: ${src} • ${date || '—'}`;
  }catch(e){
    console.error('PP erro:', e);
    document.getElementById('pp-value').innerText = '—';
    document.getElementById('pp-sub').innerText   = COMMODITIES_API_KEY ? 'Falha ao ler PP' : 'Informe chave da API ou use market.csv';
  }
}

/************* RENDER *************/
function renderAll(){
  const sub=subset();
  updateKPIs(sub);
  drawLine(sub);
  drawCurrentMonthAverage();
  drawYearAverage(sub);

  const mi=document.getElementById('mesIni'), mf=document.getElementById('mesFim');
  if(mi && mf && mi.selectedOptions.length && mf.selectedOptions.length){
    document.getElementById('periodo').innerText=`(${mi.selectedOptions[0].text} - ${mf.selectedOptions[0].text})`;
  }
}

/************* LOAD *************/
async function loadAndRender(force=false){
  try{
    const txt = await fetchTextSafe(TXT_URL);
    if(!txt) throw new Error('Não foi possível carregar fretes.txt');
    const newHash = simpleHash(txt);

    if(force || newHash!==lastHash){
      let parsed = parseTxtNew(txt);
      HAS_MODAL = parsed.length>0;
      if(!parsed.length){ parsed = parseTxtOld(txt); HAS_MODAL = false; }
      if(!parsed.length) throw new Error('fretes.txt sem registros válidos.');
      DATA = parsed; lastHash=newHash;

      const ds=document.getElementById('dataSource');
      if(ds) ds.innerText = `Fonte: fretes.txt${HAS_MODAL?' (formato longo c/ modal)':''}`;

      initFilters();
      renderAll();

      const up=document.getElementById('updatedAt'); if(up) up.innerText=`Atualizado: ${nowStr()}`;
    }
  }catch(err){
    console.error('[fretes] Erro em loadAndRender:', err);
    const up=document.getElementById('updatedAt'); if(up) up.innerText='Erro ao atualizar';
  }
}

/************* BOOT *************/
let pollTimer=null;
document.addEventListener('DOMContentLoaded', async ()=>{
  const themeBtn=document.getElementById('themeToggle');
  (function initTheme(){
    let theme='dark';
    try{
      const saved=localStorage.getItem('theme');
      if(saved) theme=saved;
      else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) theme='light';
    }catch{}
    document.documentElement.setAttribute('data-theme', theme);
    if(themeBtn) themeBtn.textContent=(theme==='dark'?'🌙':'☀️');
  })();
  if(themeBtn) themeBtn.addEventListener('click', ()=>{
    const cur=document.documentElement.getAttribute('data-theme');
    const next=cur==='dark'?'light':'dark';
    document.documentElement.setAttribute('data-theme', next);
    try{ localStorage.setItem('theme', next);}catch{}
    renderAll();
  });

  const clearBtn=document.getElementById('limpar');
  if(clearBtn) clearBtn.addEventListener('click', ()=>{ initFilters(); renderAll(); });

  document.getElementById('mesIni').addEventListener('change', renderAll);
  document.getElementById('mesFim').addEventListener('change', renderAll);
  const modalSel=document.getElementById('modalSelect'); if(modalSel) modalSel.addEventListener('change', renderAll);
  document.getElementById('reloadBtn').addEventListener('click', ()=> { loadAndRender(true); fillMarketCards(); });

  await loadAndRender(true);
  await fillMarketCards();

  pollTimer=setInterval(()=>{ loadAndRender(); fillMarketCards(); }, POLL_MS);
  document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='visible'){ loadAndRender(); fillMarketCards(); } });

  window.addEventListener('resize', ()=>['chart-line','chart-current','chart-year'].forEach(id=>{
    const el=document.getElementById(id); if(el && el.data){ try{ Plotly.Plots.resize(el);}catch{} }
  }));
});
