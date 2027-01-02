// Dinheiro na Moral · Carteira na Moral
// Busca os preços uma vez por dia útil (21h de Brasília, com nova tentativa às 23h) e grava dados/precos.json.
// Fontes (todas gratuitas e sem cadastro): arquivo diário de cotações da B3 (COTAHIST),
// CoinGecko (criptomoedas) e Banco Central (SGS).
import fs from 'node:fs/promises';
import { execSync } from 'node:child_process';

const ARQ = 'dados/precos.json';
const B3 = ['PETR4','VALE3','ITUB4','BBAS3','ABEV3','WEGE3','MGLU3','LREN3','SUZB3','SLCE3','VIVT3','SBSP3','TAEE11','RENT3','RADL3','EMBJ3','JBSS32','ROXO34','BOVA11','IVVB11','HGLG11','XPML11','KNRI11','MXRF11'];
const CG_KEY = process.env.COINGECKO_KEY || '';

const hojeBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const diaSemana = d => new Date(d + 'T12:00:00Z').getUTCDay(); // 0 dom ... 5 sex
const num = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;

async function json(url, opt = {}) {
  let r = await fetch(url, opt);
  if (r.status === 304) r = await fetch(url, Object.assign({}, opt, { cache: 'no-store', headers: Object.assign({ 'Cache-Control': 'no-cache', Pragma: 'no-cache' }, opt.headers || {}) }));
  if (!r.ok) throw new Error(url.split('?')[0] + ' → HTTP ' + r.status);
  return r.json();
}

// Arquivo diário da B3: COTAHIST_Dddmmaaaa.ZIP (texto de largura fixa, registros tipo 01).
async function cotahist(dia) {
  const [a, m, d] = dia.split('-');
  const url = 'https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_D' + d + m + a + '.ZIP';
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Dinheiro na Moral)' } });
  if (!r.ok) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 100 || buf[0] !== 0x50) return null; // não é um .zip
  await fs.writeFile('/tmp/cotahist.zip', buf);
  const txt = execSync('unzip -p /tmp/cotahist.zip', { maxBuffer: 256 * 1024 * 1024 }).toString('latin1');
  return lerCotahist(txt, dia);
}
export function lerCotahist(txt, dia) {
  const out = {};
  for (const l of txt.split(/\r?\n/)) {
    if (l.slice(0, 2) !== '01' || l.slice(24, 27) !== '010') continue; // só mercado à vista
    const tk = l.slice(12, 24).trim();
    if (!B3.includes(tk)) continue;
    const p = parseInt(l.slice(108, 121), 10) / 100; // PREULT: preço de fechamento
    if (p > 0) out[tk] = p;
  }
  return Object.keys(out).length ? { dia, p: out } : null;
}

async function sgs(serie) {
  const j = await json('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + serie + '/dados/ultimos/1?formato=json');
  const x = j && j[0];
  return x ? { v: parseFloat(String(x.valor).replace(',', '.')), d: x.data } : null;
}

// Histórico do rendimento da poupança (Banco Central, SGS), guardado por mês: taxa da data de aniversário dia 10.
// Série 25: depósitos até 03/05/2012 (regra antiga). Série 195: depósitos a partir de 04/05/2012 (regra atual).
const brData = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
async function sgsFaixa(serie, ini, fim) {
  if (ini > fim) return [];
  let j;
  try { j = await json('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + serie + '/dados?formato=json&dataInicial=' + brData(ini) + '&dataFinal=' + brData(fim)); } catch (e) { if (/HTTP 404/.test(e.message)) return []; throw e; } // 404: sem dados no período
  return Array.isArray(j) ? j : [];
}
export function poupDia10(lista, h = {}) {
  for (const x of lista || []) {
    const [d, m, a] = String(x.data || '').split('/');
    const v = parseFloat(String(x.valor).replace(',', '.'));
    if (d === '10' && a && isFinite(v) && v > -1 && v < 5) h[a + '-' + m] = v;
  }
  return h;
}
export async function poupHist(hoje) {
  const ano = +hoje.slice(0, 4), h = {};
  poupDia10(await sgsFaixa(25, (ano - 16) + '-01-01', '2012-05-03'), h);
  for (let y = 2012; y <= ano; y += 5) {
    const ini = y === 2012 ? '2012-05-04' : y + '-01-01';
    let fim = Math.min(y + 4, ano) + '-12-31';
    if (fim > hoje) fim = hoje;
    poupDia10(await sgsFaixa(195, ini, fim), h);
  }
  return h;
}

async function main() {
  let ant = {};
  try { ant = JSON.parse(await fs.readFile(ARQ, 'utf8')); } catch (e) {}
  const hoje = hojeBR();
  const p = Object.assign({}, ant.p || {});
  const nomes = Object.assign({}, ant.n || {});
  const erros = [];

  // Procura o arquivo do dia; se ainda não saiu (ou foi feriado), usa o último pregão disponível.
  let pregao = null;
  for (let i = 0; i < 7 && !pregao; i++) {
    const d = new Date(hoje + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - i);
    const dia = d.toISOString().slice(0, 10), w = d.getUTCDay();
    if (w === 0 || w === 6) continue;
    try { pregao = await cotahist(dia); } catch (e) { erros.push('B3 ' + dia + ': ' + e.message); }
  }
  if (pregao) { Object.assign(p, pregao.p); B3.filter(t => !pregao.p[t]).forEach(t => erros.push(t + ': sem negócio em ' + pregao.dia)); }
  else erros.push('B3: nenhum arquivo de cotações encontrado nos últimos dias');

  try {
    const h = CG_KEY ? { 'x-cg-demo-api-key': CG_KEY } : {};
    const j = await json('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=brl', { headers: h });
    if (num(j.bitcoin && j.bitcoin.brl)) p.BTC = j.bitcoin.brl;
    if (num(j.ethereum && j.ethereum.brl)) p.ETH = j.ethereum.brl;
  } catch (e) { erros.push('CoinGecko: ' + e.message); }

  const tx = Object.assign({}, ant.tx || {});
  const series = { selic: 11, cdi: 12, poup: 195, usd: 1 };
  for (const [k, s] of Object.entries(series)) {
    try { const r = await sgs(s); if (r && isFinite(r.v) && r.v > 0) tx[k] = r; } catch (e) { erros.push('BC ' + k + ': ' + e.message); }
  }
  try {
    const h = await poupHist(hoje);
    if (Object.keys(h).length >= 24) tx.poupHist = h; else erros.push('BC poupança histórico: poucos dados');
  } catch (e) { erros.push('BC poupança histórico: ' + e.message); }
  if (tx.usd && tx.usd.v) p.USD = tx.usd.v;

  const out = {
    v: 1,
    data: hoje,
    pregao: pregao ? pregao.dia : (ant.pregao || null),
    atualizado: new Date().toISOString(),
    p, n: nomes, tx,
    ant: ant.data && ant.data !== hoje ? { data: ant.data, p: ant.p } : (ant.ant || null),
    sexta: ant.sexta || null,
    sextaAnt: ant.sextaAnt || null,
    fontes: 'Cotações: B3 (arquivo diário de cotações), CoinGecko (criptomoedas) e Banco Central do Brasil (Selic, CDI, poupança e dólar PTAX).',
    erros
  };
  // Na sexta-feira (busca das 21h; a das 23h confirma), os preços do último pregão viram a referência para operar no fim de semana.
  if (diaSemana(hoje) === 5) {
    if (ant.sexta && ant.sexta.data !== hoje) out.sextaAnt = ant.sexta;
    out.sexta = { data: hoje, p: Object.assign({}, p) };
  }
  await fs.mkdir('dados', { recursive: true });
  await fs.writeFile(ARQ, JSON.stringify(out));
  console.log('Preços gravados:', Object.keys(p).length, 'ativos.', erros.length ? 'Avisos: ' + erros.join(' | ') : 'Sem erros.');
}

if (process.argv[1] && process.argv[1].endsWith('precos.mjs')) main().catch(e => { console.error(e); process.exit(1); });
