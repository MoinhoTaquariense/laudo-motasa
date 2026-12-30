const router = require('express').Router();
const multer = require('multer');
const db = require('../config/database');
const fsSync = require('fs');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const campos = ['cliente', 'produto', 'lote', 'validade', 'emissao', 'operador'];
const cellPattern = /^[A-Z]{1,3}[1-9][0-9]{0,6}$/;
const dateValid = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const formatDate = s => s.split('-').reverse().join('/');

router.post('/tabelas/:id/modelo', upload.single('modelo'), async (req, res) => {
  try {
    if (!req.file || !/\.xlsx$/i.test(req.file.originalname) || req.file.buffer.subarray(0, 2).toString() !== 'PK')
      return res.status(400).json({ error: 'Selecione um arquivo .xlsx válido.' });
    const result = await db.query('UPDATE tabelas SET modelo_excel=$1, modelo_nome=$2 WHERE id=$3 RETURNING id', [req.file.buffer, req.file.originalname, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Tabela não encontrada.' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/tabelas/:id/celulas', async (req, res) => {
  try {
    const celulas = Object.fromEntries(campos.map(k => [k, String(req.body[k] || '').trim().toUpperCase()]));
    celulas.lote2 = String(req.body.lote2 || '').trim().toUpperCase();
    const enderecos = Object.values(celulas).filter(Boolean);
    if (campos.some(k => !cellPattern.test(celulas[k])) || (celulas.lote2 && !cellPattern.test(celulas.lote2)) || new Set(enderecos).size !== enderecos.length)
      return res.status(400).json({ error: 'Informe uma célula válida e diferente para cada campo.' });
    const result = await db.query('UPDATE tabelas SET celulas=$1 WHERE id=$2 RETURNING id', [JSON.stringify(celulas), req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Tabela não encontrada.' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/farinhas', async (req, res) => {
  try {
    if (!/^\d+$/.test(String(req.query.tabela_id || ''))) return res.status(400).json({ error: 'Selecione uma tabela.' });
    const result = await db.query('SELECT id, nome FROM farinhas WHERE tabela_id=$1 ORDER BY nome', [req.query.tabela_id]);
    res.json(result.rows.map(r => r.nome));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

function sortear(row) {
  const min = Number(row.valormin), max = Number(row.valormax);
  if (row.formato === 7) {
    if (row.passo_cinco_segundos) {
      const low = Math.ceil(min / 5), high = Math.floor(max / 5);
      if (low > high) throw new Error(`Não há valores de 5 em 5 segundos no intervalo de ${row.nome}.`);
      const seconds = (Math.floor(Math.random() * (high - low + 1)) + low) * 5;
      return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }
    const seconds = Math.floor(Math.random() * (Math.floor(max) - Math.ceil(min) + 1)) + Math.ceil(min);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
  if (row.passo_meio) {
    const low = Math.ceil(min * 2 - 1e-8), high = Math.floor(max * 2 + 1e-8);
    if (low > high) throw new Error(`Não há múltiplos de 0,50 no intervalo de ${row.nome}.`);
    const number = (Math.floor(Math.random() * (high - low + 1)) + low) / 2;
    if (row.formato === 8) return `${String(number).replace('.', ',')} J`;
    return row.formato === 1 ? `${number.toFixed(2).replace('.', ',')}%` : number;
  }
  const precision = (original, numeric) => {
    const value = original == null ? String(numeric).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : String(original);
    return (value.split('.')[1] || '').length;
  };
  const places = row.formato === 2 ? 0 : Math.max(precision(row.vmin_str, row.valormin), precision(row.vmax_str, row.valormax));
  const scale = 10 ** Math.min(places, 6);
  const low = Math.ceil(min * scale - 1e-8), high = Math.floor(max * scale + 1e-8);
  if (low > high) throw new Error(`Intervalo inválido para ${row.nome}.`);
  const number = (Math.floor(Math.random() * (high - low + 1)) + low) / scale;
  if (row.formato === 8) return `${number.toFixed(Math.min(places, 6)).replace('.', ',')} J`;
  return row.formato === 1 ? `${number.toFixed(Math.min(places, 6)).replace('.', ',')}%` : number;
}

function pythonPath() {
  const bundled = path.join(process.env.USERPROFILE || '', '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe');
  return process.env.PYTHON_PATH || (fsSync.existsSync(bundled) ? bundled : 'python');
}
function libreOfficePath() {
  if (process.env.LIBREOFFICE_PATH) return process.env.LIBREOFFICE_PATH;
  for (const candidate of [
    'C:\\Program Files\\LibreOffice\\program\\soffice.com',
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
  ]) {
    if (fsSync.existsSync(candidate)) return candidate;
  }
  return 'soffice';
}
async function escreverExcel(modelo, valores) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'laudo-'));
  try {
    const input = path.join(dir, 'modelo.xlsx'), output = path.join(dir, 'laudo.xlsx');
    await fs.writeFile(input, modelo);
    await new Promise((resolve, reject) => {
      const child = spawn(pythonPath(), [path.join(__dirname, '..', 'gerar_excel.py')], { windowsHide: true });
      let error = '';
      child.stderr.on('data', chunk => { error += chunk.toString(); });
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(`Erro ao preencher o Excel: ${error.trim()}`)));
      child.stdin.end(JSON.stringify({ modelo: input, saida: output, valores }));
    });
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
async function converterExcelParaPdf(excelBuffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'laudo-pdf-'));
  try {
    const input = path.join(dir, 'laudo.xlsx');
    const output = path.join(dir, 'laudo.pdf');
    const profileDir = path.join(dir, 'profile');
    await fs.writeFile(input, excelBuffer);
    await new Promise((resolve, reject) => {
      const args = [
        '--headless',
        '--nologo',
        '--nofirststartwizard',
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        '--convert-to', 'pdf',
        '--outdir', dir,
        input,
      ];
      const child = spawn(libreOfficePath(), args, { windowsHide: true });
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk.toString(); });
      child.on('error', err => {
        if (err && err.code === 'ENOENT') {
          reject(new Error('LibreOffice não encontrado no servidor para gerar o PDF.'));
        } else {
          reject(err);
        }
      });
      child.on('close', code => code === 0 ? resolve() : reject(new Error(`Erro ao converter o laudo para PDF: ${stderr.trim() || `código ${code}`}`)));
    });
    return await fs.readFile(output);
  } finally { await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
function normalizarValores(resultados) {
  // Valores antigos podem conter porcentagens com ponto. Preserve o sorteio e
  // normalize somente a apresentação; decimais viram texto para garantir
  // a vírgula independentemente da configuração regional do Excel.
  return Object.fromEntries(Object.entries(resultados || {}).map(([address, value]) => {
    const key = address.toUpperCase();
    if (typeof value === 'number' && !Number.isInteger(value)) return [key, String(value).replace('.', ',')];
    if (typeof value === 'string' && /^-?\d+\.\d+\s*%$/.test(value)) return [key, value.replace('.', ',')];
    return [key, value];
  }));
}
function montarEscritas(resultados, celulas, meta) {
  const writes = normalizarValores(resultados);
  const values = {
    cliente: `${meta.cliente_codigo} - ${meta.cliente_nome}`,
    produto: meta.produto,
    operador: meta.operador,
    lote: formatDate(meta.lote),
    emissao: formatDate(meta.emissao),
    validade: meta.validade,
  };
  for (const field of campos) {
    const address = String(celulas?.[field] || '').toUpperCase();
    if (!cellPattern.test(address) || Object.hasOwn(writes, address)) throw new Error(`Confira a célula configurada para ${field}; ela está ausente ou em conflito.`);
    writes[address] = values[field];
  }
  const segundaCelula = String(celulas?.lote2 || '').toUpperCase();
  if (segundaCelula) {
    if (!cellPattern.test(segundaCelula) || Object.hasOwn(writes, segundaCelula)) throw new Error('Confira a célula configurada para a segunda data do lote; ela é inválida ou está em conflito.');
    writes[segundaCelula] = meta.lote2 ? formatDate(meta.lote2) : '';
  }
  return writes;
}

router.post('/laudos', async (req, res) => {
  const { tabela_id, farinha, cliente_id, operador, lote, lote2, emissao, validade } = req.body;
  if (!Number.isInteger(Number(tabela_id)) || !Number.isInteger(Number(cliente_id)) || Number(cliente_id) < 1 || ![farinha, operador, validade].every(s => typeof s === 'string' && s.trim()) || operador.trim().length > 200 || !dateValid(lote) || !dateValid(emissao) || (lote2 != null && lote2 !== '' && (typeof lote2 !== 'string' || !dateValid(lote2))))
    return res.status(400).json({ error: 'Preencha todos os campos e informe datas válidas.' });
  const connection = await db.connect().catch(() => null);
  if (!connection) return res.status(503).json({ error: 'Não foi possível acessar o banco de dados.' });
  try {
    await connection.query('BEGIN');
    const cliente = (await connection.query('SELECT codigo, nome FROM clientes WHERE id=$1 FOR SHARE', [cliente_id])).rows[0];
    if (!cliente) throw new Error('Selecione um cliente cadastrado.');
    const registered = (await connection.query('SELECT nome, produto FROM farinhas WHERE tabela_id=$1 AND lower(trim(nome))=lower(trim($2)) FOR SHARE', [tabela_id, farinha])).rows[0];
    if (!registered) throw new Error('Selecione uma farinha cadastrada nesta tabela.');
    if (!registered.produto?.trim()) throw new Error('Cadastre o nome do produto nesta farinha antes de gerar o laudo.');
    const flour = registered.nome;
    await connection.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${tabela_id}:${flour.toLocaleLowerCase('pt-BR')}:${lote}`]);
    const t = (await connection.query('SELECT nome, modelo_excel, celulas FROM tabelas WHERE id=$1', [tabela_id])).rows[0];
    if (!t?.modelo_excel) throw new Error('Envie um modelo Excel para esta tabela antes de gerar o laudo.');
    if (!cellPattern.test(String(t.celulas?.operador || '').toUpperCase())) throw new Error('Configure a célula do operador em Configurações → Células antes de gerar o laudo.');
    if (lote2 && !cellPattern.test(String(t.celulas?.lote2 || '').toUpperCase())) throw new Error('Configure a célula da segunda data do lote em Configurações → Células antes de gerar o laudo.');
    const elementosAtivos = (await connection.query('SELECT nome, upper(posicao) AS posicao FROM elementos WHERE tabela_id=$1 AND ativo AND formato IN (1,2,3,7,8) ORDER BY id', [tabela_id])).rows;
    const existing = (await connection.query('SELECT valores FROM laudos_gerados WHERE tabela_id=$1 AND lower(farinha)=lower($2) AND lote=$3', [tabela_id, flour, lote])).rows[0];
    let resultados = existing?.valores;
    if (resultados) {
      // O histórico permanece salvo, mas elementos excluídos não devem voltar
      // a ser preenchidos ao emitir novamente um laudo do mesmo lote.
      const posicoesAtivas = new Set(elementosAtivos.map(e => e.posicao));
      resultados = Object.fromEntries(Object.entries(resultados).filter(([posicao]) => posicoesAtivas.has(posicao.toUpperCase())));
    }
    if (!resultados) {
      const rows = (await connection.query(`SELECT e.id, e.nome, e.posicao, e.formato, i.id AS intervalo_id, i.valormin, i.valormax, i.vmin_str, i.vmax_str, i.passo_meio, i.passo_cinco_segundos
        FROM elementos e LEFT JOIN intervalos i ON i.elemento_id=e.id AND i.ativo AND lower(trim(i.farinha))=lower($2)
        WHERE e.tabela_id=$1 AND e.ativo AND e.formato IN (1,2,3,7,8) ORDER BY e.id`, [tabela_id, flour])).rows;
      if (!rows.length) throw new Error('Não há elementos numéricos configurados para esta tabela.');
      const ids = new Set(); resultados = {};
      for (const row of rows) {
        if (!row.intervalo_id) throw new Error(`Falta intervalo para ${row.nome} na farinha ${flour}.`);
        if (ids.has(row.id)) throw new Error(`Há mais de um intervalo para ${row.nome} e ${flour}; revise os cadastros.`);
        if (!cellPattern.test(row.posicao.toUpperCase()) || resultados[row.posicao.toUpperCase()] !== undefined) throw new Error(`Posição inválida ou repetida para ${row.nome}.`);
        ids.add(row.id); resultados[row.posicao.toUpperCase()] = sortear(row);
      }
      await connection.query('INSERT INTO laudos_gerados (tabela_id, farinha, lote, valores) VALUES ($1,$2,$3,$4)', [tabela_id, flour, lote, JSON.stringify(resultados)]);
    }
    const meta = {
      cliente_codigo: cliente.codigo,
      cliente_nome: cliente.nome,
      produto: registered.produto.trim(),
      operador: operador.trim(),
      lote,
      lote2: lote2 || null,
      emissao,
      validade: validade.trim(),
    };
    const valoresNormalizados = normalizarValores(resultados);
    const writes = montarEscritas(valoresNormalizados, t.celulas, meta);
    const nomePorPosicao = new Map(elementosAtivos.map(e => [e.posicao, e.nome]));
    const parametros = Object.entries(valoresNormalizados).map(([posicao, valor]) => ({
      nome: nomePorPosicao.get(posicao) || posicao,
      posicao,
      valor: String(valor),
    }));
    const buffer = await escreverExcel(t.modelo_excel, writes);
    const hist = await connection.query(
      `INSERT INTO historico_laudos
        (tabela_id, tabela_nome, farinha, produto, cliente_id, cliente_codigo, cliente_nome, operador, lote, lote2, emissao, validade, valores, parametros, celulas)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        Number(tabela_id), t.nome, flour, meta.produto,
        Number(cliente_id), meta.cliente_codigo, meta.cliente_nome,
        meta.operador, meta.lote, meta.lote2, meta.emissao, meta.validade,
        JSON.stringify(valoresNormalizados), JSON.stringify(parametros), JSON.stringify(t.celulas || {}),
      ]
    );
    await connection.query('COMMIT');
    res.setHeader('X-Historico-Id', String(hist.rows[0].id));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="laudo.xlsx"');
    res.send(buffer);
  } catch (e) { await connection.query('ROLLBACK').catch(() => {}); res.status(400).json({ error: e.message }); }
  finally { connection.release(); }
});

router.get('/historico-laudos', async (req, res) => {
  try {
    const conditions = [];
    const params = [];
    const push = val => { params.push(val); return `$${params.length}`; };

    const busca = String(req.query.busca || '').trim();
    if (busca) {
      const p = push(`%${busca}%`);
      conditions.push(`(h.cliente_codigo ILIKE ${p} OR h.cliente_nome ILIKE ${p} OR h.farinha ILIKE ${p} OR h.produto ILIKE ${p} OR h.operador ILIKE ${p} OR h.tabela_nome ILIKE ${p} OR CAST(h.id AS TEXT) = ${push(busca)})`);
    }
    if (req.query.tabela_id && /^\d+$/.test(String(req.query.tabela_id))) {
      conditions.push(`h.tabela_id = ${push(Number(req.query.tabela_id))}`);
    }
    const farinhaFiltro = String(req.query.farinha || '').trim();
    if (farinhaFiltro) {
      conditions.push(`lower(trim(h.farinha)) = lower(trim(${push(farinhaFiltro)}))`);
    }
    if (req.query.emissao_inicio && dateValid(String(req.query.emissao_inicio))) {
      conditions.push(`h.emissao >= ${push(String(req.query.emissao_inicio))}`);
    }
    if (req.query.emissao_fim && dateValid(String(req.query.emissao_fim))) {
      conditions.push(`h.emissao <= ${push(String(req.query.emissao_fim))}`);
    }
    if (req.query.lote && dateValid(String(req.query.lote))) {
      conditions.push(`(h.lote = ${push(String(req.query.lote))} OR h.lote2 = $${params.length})`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const ordenar = String(req.query.ordenar || 'lote_desc');
    const orderBy =
      ordenar === 'lote_asc'
        ? 'h.lote ASC, h.criado_em ASC, h.id ASC'
        : ordenar === 'criado_desc'
          ? 'h.criado_em DESC, h.id DESC'
          : 'h.lote DESC, h.criado_em DESC, h.id DESC';

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const offset = (page - 1) * limit;

    const countResult = await db.query(
      `SELECT COUNT(*)::int AS total, to_char(MAX(h.lote), 'YYYY-MM-DD') AS lote_mais_recente FROM historico_laudos h ${where}`,
      params
    );
    const total = countResult.rows[0].total;
    const loteMaisRecente = countResult.rows[0].lote_mais_recente || null;

    const resumoResult = await db.query(`
      SELECT
        COUNT(*)::int AS total_geral,
        COUNT(*) FILTER (WHERE criado_em::date = CURRENT_DATE)::int AS hoje
      FROM historico_laudos
    `);

    const farinhasParams = [];
    const farinhasWhere =
      req.query.tabela_id && /^\d+$/.test(String(req.query.tabela_id))
        ? (farinhasParams.push(Number(req.query.tabela_id)), 'WHERE tabela_id = $1')
        : '';
    const farinhasResult = await db.query(
      `SELECT farinha, MAX(produto) AS produto
       FROM historico_laudos
       ${farinhasWhere}
       GROUP BY farinha
       ORDER BY farinha`,
      farinhasParams
    );

    const listParams = [...params, limit, offset];
    const itemsResult = await db.query(
      `SELECT
        h.id, h.tabela_id, h.tabela_nome, h.farinha, h.produto,
        h.cliente_id, h.cliente_codigo, h.cliente_nome, h.operador,
        to_char(h.lote, 'YYYY-MM-DD') AS lote,
        to_char(h.lote2, 'YYYY-MM-DD') AS lote2,
        to_char(h.emissao, 'YYYY-MM-DD') AS emissao,
        h.validade, h.parametros, h.criado_em,
        (t.modelo_excel IS NOT NULL) AS pode_reimprimir
      FROM historico_laudos h
      LEFT JOIN tabelas t ON t.id = h.tabela_id
      ${where}
      ORDER BY ${orderBy}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    res.json({
      items: itemsResult.rows,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      loteMaisRecente,
      farinhasDisponiveis: farinhasResult.rows,
      resumo: {
        totalGeral: resumoResult.rows[0].total_geral,
        hoje: resumoResult.rows[0].hoje,
      },
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/historico-laudos/:id', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const result = await db.query(
      `SELECT
        h.id, h.tabela_id, h.tabela_nome, h.farinha, h.produto,
        h.cliente_id, h.cliente_codigo, h.cliente_nome, h.operador,
        to_char(h.lote, 'YYYY-MM-DD') AS lote,
        to_char(h.lote2, 'YYYY-MM-DD') AS lote2,
        to_char(h.emissao, 'YYYY-MM-DD') AS emissao,
        h.validade, h.valores, h.parametros, h.celulas, h.criado_em,
        (t.modelo_excel IS NOT NULL) AS pode_reimprimir
      FROM historico_laudos h
      LEFT JOIN tabelas t ON t.id = h.tabela_id
      WHERE h.id = $1`,
      [Number(req.params.id)]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Laudo não encontrado no histórico.' });
    res.json(result.rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

async function reconstruirExcelDoHistorico(id) {
  const result = await db.query(
    `SELECT
      h.id, h.tabela_id, h.tabela_nome, h.farinha, h.produto,
      h.cliente_codigo, h.cliente_nome, h.operador,
      to_char(h.lote, 'YYYY-MM-DD') AS lote,
      to_char(h.lote2, 'YYYY-MM-DD') AS lote2,
      to_char(h.emissao, 'YYYY-MM-DD') AS emissao,
      h.validade, h.valores, h.celulas,
      t.modelo_excel
    FROM historico_laudos h
    LEFT JOIN tabelas t ON t.id = h.tabela_id
    WHERE h.id = $1`,
    [id]
  );
  if (!result.rowCount) {
    const err = new Error('Laudo não encontrado no histórico.');
    err.status = 404;
    throw err;
  }
  const row = result.rows[0];
  if (!row.modelo_excel) {
    const err = new Error('O modelo Excel desta tabela não está mais disponível para reimpressão.');
    err.status = 400;
    throw err;
  }
  const writes = montarEscritas(row.valores, row.celulas, row);
  const excelBuffer = await escreverExcel(row.modelo_excel, writes);
  return { row, excelBuffer };
}

router.get('/historico-laudos/:id/pdf', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const { row, excelBuffer } = await reconstruirExcelDoHistorico(Number(req.params.id));
    const pdfBuffer = await converterExcelParaPdf(excelBuffer);
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    const filename = `laudo-${row.id}-${row.lote}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
    res.send(pdfBuffer);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

router.get('/historico-laudos/:id/excel', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const { row, excelBuffer } = await reconstruirExcelDoHistorico(Number(req.params.id));
    const filename = `laudo-${row.id}-${row.lote}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(excelBuffer);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

router.delete('/historico-laudos/:id', async (req, res) => {
  if (!/^\d+$/.test(String(req.params.id))) return res.status(400).json({ error: 'ID inválido.' });
  try {
    const result = await db.query('DELETE FROM historico_laudos WHERE id = $1 RETURNING id', [Number(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'Laudo não encontrado no histórico.' });
    res.status(204).end();
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
