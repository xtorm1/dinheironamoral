// Dinheiro na Moral · Carteira na Moral
// Busca os preços uma vez por dia útil (20h de Brasília) e grava dados/precos.json.
// Fontes: brapi (B3, exige BRAPI_TOKEN), CoinGecko (cripto, pública) e Banco Central (SGS).
import fs from 'node:fs/promises';

const ARQ = 'dados/precos.json';
const B3 = ['PETR4','VALE3','ITUB4','BBAS3','ABEV3','WEGE3','MGLU3','LREN3','SUZB3','SLCE3','VIVT3','SBSP3','TAEE11','RENT3','RADL3','EMBJ3','JBSS32','ROXO34','BOVA11','IVVB11','HGLG11','XPML11','KNRI11','MXRF11'];
const TOKEN = process.env.BRAPI_TOKEN || '';
const CG_KEY = process.env.COINGECKO_KEY || '';

const hojeBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const diaSemana = d => new Date(d + 'T12:00:00Z').getUTCDay(); // 0 dom ... 5 sex
const num = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;
const esperar = ms => new Promise(r => setTimeout(r, ms));

async function json(url, opt = {}) {
  const r = await fetch(url, opt);
  if (!r.ok) throw new Error(url.split('?')[0] + ' → HTTP ' + r.status);
  return r.json();
}

async function brapi(tk) {
  const h = TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {};
  const j = await json('https://brapi.dev/api/quote/' + tk, { headers: h });
  const x = j && j.results && j.results[0];
  return x ? { p: num(x.regularMarketPrice), n: x.shortName || x.longName || tk, t: x.regularMarketTime || null } : null;
}

async function sgs(serie) {
  const j = await json('https://api.bcb.gov.br/dados/serie/bcdata.sgs.' + serie + '/dados/ultimos/1?formato=json');
  const x = j && j[0];
  return x ? { v: parseFloat(String(x.valor).replace(',', '.')), d: x.data } : null;
}

async function main() {
  let ant = {};
  try { ant = JSON.parse(await fs.readFile(ARQ, 'utf8')); } catch (e) {}
  const hoje = hojeBR();
  const p = Object.assign({}, ant.p || {});
  const nomes = Object.assign({}, ant.n || {});
  const erros = [];

  for (const tk of B3) {
    try { const r = await brapi(tk); if (r && r.p) { p[tk] = r.p; nomes[tk] = r.n; } else erros.push(tk + ': sem preço'); }
    catch (e) { erros.push(tk + ': ' + e.message); }
    await esperar(400);
  }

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
  if (tx.usd && tx.usd.v) p.USD = tx.usd.v;

  const out = {
    v: 1,
    data: hoje,
    atualizado: new Date().toISOString(),
    p, n: nomes, tx,
    ant: ant.data && ant.data !== hoje ? { data: ant.data, p: ant.p } : (ant.ant || null),
    sexta: ant.sexta || null,
    sextaAnt: ant.sextaAnt || null,
    fontes: 'Cotações: brapi.dev (B3), CoinGecko (criptomoedas) e Banco Central do Brasil (Selic, CDI, poupança e dólar PTAX).',
    erros
  };
  // Na sexta-feira (ou no último dia útil da semana), os preços viram a referência para operar no fim de semana.
  if (diaSemana(hoje) === 5) {
    if (ant.sexta && ant.sexta.data !== hoje) out.sextaAnt = ant.sexta;
    out.sexta = { data: hoje, p: Object.assign({}, p) };
  }
  await fs.mkdir('dados', { recursive: true });
  await fs.writeFile(ARQ, JSON.stringify(out));
  console.log('Preços gravados:', Object.keys(p).length, 'ativos.', erros.length ? 'Avisos: ' + erros.join(' | ') : 'Sem erros.');
}

main().catch(e => { console.error(e); process.exit(1); });
