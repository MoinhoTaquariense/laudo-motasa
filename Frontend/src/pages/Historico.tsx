import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  Loader2,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  User,
  Wheat,
} from 'lucide-react';
import AppShell, { PageHeading } from '@/components/AppShell';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  baixarLaudoExcel,
  detalhesHistoricoLaudo,
  excluirHistoricoLaudo,
  getTabelasSQL,
  listarHistoricoLaudos,
  reimprimirLaudoPdf,
  type HistoricoLaudoDetalhe,
  type HistoricoLaudoItem,
} from '@/lib/api';

const formatarData = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
const formatarDataHora = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function Historico() {
  const navigate = useNavigate();
  const [tabelas, setTabelas] = useState<{ id: number; nome: string }[]>([]);
  const [farinhasDisponiveis, setFarinhasDisponiveis] = useState<{ farinha: string; produto: string }[]>([]);
  const [loteMaisRecente, setLoteMaisRecente] = useState<string | null>(null);
  const [items, setItems] = useState<HistoricoLaudoItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [resumo, setResumo] = useState({ totalGeral: 0, hoje: 0 });

  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [tabelaId, setTabelaId] = useState('');
  const [farinha, setFarinha] = useState('');
  const [lote, setLote] = useState('');
  const [emissaoInicio, setEmissaoInicio] = useState('');
  const [emissaoFim, setEmissaoFim] = useState('');
  const [ordenar, setOrdenar] = useState<'lote_desc' | 'lote_asc'>('lote_desc');

  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [acaoId, setAcaoId] = useState<string | null>(null);

  const [detalheAberto, setDetalheAberto] = useState(false);
  const [detalhe, setDetalhe] = useState<HistoricoLaudoDetalhe | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);

  useEffect(() => {
    getTabelasSQL().then(setTabelas).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setBuscaAplicada(busca);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [busca]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      const data = await listarHistoricoLaudos({
        busca: buscaAplicada,
        tabela_id: tabelaId,
        farinha,
        lote,
        emissao_inicio: emissaoInicio,
        emissao_fim: emissaoFim,
        ordenar,
        page,
        limit: 20,
      });
      setItems(data.items);
      setTotal(data.total);
      setTotalPages(data.totalPages);
      setLoteMaisRecente(data.loteMaisRecente);
      setFarinhasDisponiveis(data.farinhasDisponiveis || []);
      setResumo(data.resumo);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao carregar o histórico de laudos.');
    } finally {
      setCarregando(false);
    }
  }, [buscaAplicada, tabelaId, farinha, lote, emissaoInicio, emissaoFim, ordenar, page]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const temFiltros = Boolean(busca || tabelaId || farinha || lote || emissaoInicio || emissaoFim);
  const limparFiltros = () => {
    setBusca('');
    setBuscaAplicada('');
    setTabelaId('');
    setFarinha('');
    setLote('');
    setEmissaoInicio('');
    setEmissaoFim('');
    setPage(1);
  };

  const abrirDetalhes = async (item: HistoricoLaudoItem) => {
    setDetalheAberto(true);
    setDetalhe(null);
    setCarregandoDetalhe(true);
    setErro('');
    try {
      setDetalhe(await detalhesHistoricoLaudo(item.id));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar os parâmetros do laudo.');
      setDetalheAberto(false);
    } finally {
      setCarregandoDetalhe(false);
    }
  };

  const handlePdf = async (item: Pick<HistoricoLaudoItem, 'id' | 'lote'>, download: boolean) => {
    const key = `${download ? 'pdf-dl' : 'pdf-print'}-${item.id}`;
    setAcaoId(key);
    setErro('');
    try {
      const blob = await reimprimirLaudoPdf(item.id, download);
      const url = URL.createObjectURL(blob);
      if (download) {
        const a = document.createElement('a');
        a.href = url;
        a.download = `laudo-${item.id}-${item.lote}.pdf`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      } else {
        const win = window.open(url, '_blank');
        if (!win) {
          const a = document.createElement('a');
          a.href = url;
          a.download = `laudo-${item.id}-${item.lote}.pdf`;
          a.click();
        }
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gerar o PDF do laudo.');
    } finally {
      setAcaoId(null);
    }
  };

  const handleExcel = async (item: Pick<HistoricoLaudoItem, 'id' | 'lote'>) => {
    const key = `xlsx-${item.id}`;
    setAcaoId(key);
    setErro('');
    try {
      const blob = await baixarLaudoExcel(item.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `laudo-${item.id}-${item.lote}.xlsx`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gerar o Excel do laudo.');
    } finally {
      setAcaoId(null);
    }
  };

  const remover = async (item: HistoricoLaudoItem) => {
    if (!window.confirm(`Remover o registro #${item.id} (${item.cliente_codigo} - ${item.cliente_nome}, lote ${formatarData(item.lote)}) do histórico?`)) return;
    setAcaoId(`del-${item.id}`);
    setErro('');
    try {
      await excluirHistoricoLaudo(item.id);
      if (detalhe?.id === item.id) setDetalheAberto(false);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível remover o registro do histórico.');
    } finally {
      setAcaoId(null);
    }
  };

  return (
    <AppShell section="historico">
      <PageHeading
        eyebrow="Rastreabilidade"
        title="Histórico de laudos"
        description="Consulte todos os laudos emitidos, visualize os parâmetros salvos e reimprima o PDF a qualquer momento sem armazenar arquivos pesados."
        action={
          <button type="button" className="btn-primary" onClick={() => navigate('/dashboard')}>
            <FileText size={16} /> Emitir novo laudo
          </button>
        }
      />

      <div className="stats-grid">
        <div className="stat-card">
          <div className="icon-tile"><History size={19} /></div>
          <div>
            <div className="stat-card-value">{resumo.totalGeral}</div>
            <div className="stat-card-label">Total de laudos emitidos</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="icon-tile gold"><Calendar size={19} /></div>
          <div>
            <div className="stat-card-value">{resumo.hoje}</div>
            <div className="stat-card-label">Emitidos hoje</div>
          </div>
        </div>
        <div className="stat-card">
          <div className="icon-tile"><Printer size={19} /></div>
          <div>
            <div className="stat-card-value">{total}</div>
            <div className="stat-card-label">{temFiltros ? 'Encontrados nos filtros' : 'Registros no histórico'}</div>
          </div>
        </div>
      </div>

      {erro && <p role="alert" className="error-message" style={{ marginBottom: 18 }}>{erro}</p>}

      <section className="panel">
        <div className="filter-bar">
          <div className="filter-grid">
            <div className="filter-field">
              <label htmlFor="hist-busca">Busca geral</label>
              <div className="search-wrap" style={{ width: '100%' }}>
                <Search size={15} />
                <input
                  id="hist-busca"
                  className="search-input"
                  placeholder="Cliente, código, farinha, produto, operador ou nº..."
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                />
              </div>
            </div>
            <div className="filter-field">
              <label htmlFor="hist-tabela">Tabela / modelo</label>
              <select
                id="hist-tabela"
                value={tabelaId}
                onChange={e => { setTabelaId(e.target.value); setFarinha(''); setPage(1); }}
              >
                <option value="">Todas as tabelas</option>
                {tabelas.map(t => (
                  <option key={t.id} value={t.id}>{t.nome}</option>
                ))}
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="hist-farinha">Farinha (código / produto)</label>
              <select
                id="hist-farinha"
                value={farinha}
                onChange={e => { setFarinha(e.target.value); setPage(1); }}
              >
                <option value="">Todas as farinhas</option>
                {farinhasDisponiveis.map(f => (
                  <option key={f.farinha} value={f.farinha}>
                    {f.produto && f.produto !== f.farinha ? `${f.farinha} - ${f.produto}` : f.farinha}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-field">
              <label htmlFor="hist-lote">Data do lote</label>
              <input
                id="hist-lote"
                type="date"
                value={lote}
                onChange={e => { setLote(e.target.value); setPage(1); }}
              />
            </div>
            <div className="filter-field">
              <label htmlFor="hist-emissao-ini">Emissão de</label>
              <input
                id="hist-emissao-ini"
                type="date"
                value={emissaoInicio}
                onChange={e => { setEmissaoInicio(e.target.value); setPage(1); }}
              />
            </div>
            <div className="filter-field">
              <label htmlFor="hist-emissao-fim">Emissão até</label>
              <input
                id="hist-emissao-fim"
                type="date"
                value={emissaoFim}
                onChange={e => { setEmissaoFim(e.target.value); setPage(1); }}
              />
            </div>
            <div>
              <button
                type="button"
                className="btn-outline"
                disabled={!temFiltros}
                onClick={limparFiltros}
                title="Limpar filtros"
                style={{ height: 40 }}
              >
                <RotateCcw size={14} /> Limpar
              </button>
            </div>
          </div>
        </div>

        <div className="toolbar">
          <div className="toolbar-title">
            Laudos registrados <span className="count-badge">{total}</span>
          </div>
          <div className="toolbar-actions">
            <button
              type="button"
              className="btn-outline"
              onClick={() => { setOrdenar(o => (o === 'lote_desc' ? 'lote_asc' : 'lote_desc')); setPage(1); }}
              title="Alternar ordenação pela data do lote"
            >
              {ordenar === 'lote_desc' ? <ArrowDownWideNarrow size={15} /> : <ArrowUpNarrowWide size={15} />}
              {ordenar === 'lote_desc' ? 'Lote: Mais recente → Mais antigo' : 'Lote: Mais antigo → Mais recente'}
            </button>
          </div>
        </div>

        {carregando ? (
          <div className="empty-state">
            <Loader2 size={26} className="animate-spin" />
            Carregando histórico de laudos...
          </div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <History size={28} />
            {temFiltros
              ? 'Nenhum laudo encontrado com os filtros aplicados.'
              : 'Nenhum laudo foi emitido ainda. Emita um laudo para começar o histórico.'}
          </div>
        ) : (
          <div>
            {items.map(item => {
              const gerandoPrint = acaoId === `pdf-print-${item.id}`;
              const gerandoDl = acaoId === `pdf-dl-${item.id}`;
              const gerandoXlsx = acaoId === `xlsx-${item.id}`;
              const excluindo = acaoId === `del-${item.id}`;
              const ocupado = gerandoPrint || gerandoDl || gerandoXlsx || excluindo;
              const ehMaisRecente = Boolean(loteMaisRecente && item.lote === loteMaisRecente);

              return (
                <div className={`history-row${ehMaisRecente ? ' latest-lot' : ''}`} key={item.id}>
                  <div className="history-main">
                    <div className="icon-tile gold" style={ehMaisRecente ? { background: '#dcf5e2', color: '#1f6f43' } : undefined}>
                      <FileText size={18} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: '#3b2e26' }}>
                          #{item.id} · {item.cliente_codigo} - {item.cliente_nome}
                        </h3>
                        {ehMaisRecente && (
                          <span className="history-tag latest">Lote mais recente</span>
                        )}
                        <span className="history-tag">{item.tabela_nome}</span>
                        <span className="history-tag subtle">
                          {Array.isArray(item.parametros) ? item.parametros.length : 0} parâmetros
                        </span>
                        {!item.pode_reimprimir && (
                          <span className="history-tag warn">Modelo indisponível</span>
                        )}
                      </div>
                      <div className="history-meta">
                        <span><Wheat size={13} /> <strong>{item.produto}</strong> ({item.farinha})</span>
                        <span>
                          <Calendar size={13} /> Lote: <strong>{formatarData(item.lote)}</strong>
                          {item.lote2 ? ` / ${formatarData(item.lote2)}` : ''}
                        </span>
                        <span>Emissão: <strong>{formatarData(item.emissao)}</strong></span>
                        <span>Validade: <strong>{item.validade}</strong></span>
                        <span><User size={13} /> {item.operador}</span>
                        <span style={{ color: '#a59a8f' }}>Gerado em {formatarDataHora(item.criado_em)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ minHeight: 38, padding: '0 14px' }}
                      disabled={!item.pode_reimprimir || ocupado}
                      onClick={() => handlePdf(item, false)}
                      title="Reimprimir laudo em PDF"
                    >
                      {gerandoPrint ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                      {gerandoPrint ? 'Gerando PDF...' : 'Reimprimir PDF'}
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={!item.pode_reimprimir || ocupado}
                      onClick={() => handlePdf(item, true)}
                      title="Baixar arquivo PDF"
                    >
                      {gerandoDl ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                      PDF
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={!item.pode_reimprimir || ocupado}
                      onClick={() => handleExcel(item)}
                      title="Baixar planilha Excel (.xlsx)"
                    >
                      {gerandoXlsx ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />}
                      Excel
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={ocupado}
                      onClick={() => abrirDetalhes(item)}
                      title="Visualizar parâmetros gerados"
                    >
                      <Eye size={14} /> Parâmetros
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={ocupado}
                      onClick={() => remover(item)}
                      title="Excluir registro do histórico"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <div className="pagination-bar">
            <span>
              Página <strong>{page}</strong> de <strong>{totalPages}</strong> ({total} registros)
            </span>
            <div className="pagination-actions">
              <button
                type="button"
                className="btn-outline"
                disabled={page <= 1 || carregando}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} /> Anterior
              </button>
              <button
                type="button"
                className="btn-outline"
                disabled={page >= totalPages || carregando}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              >
                Próxima <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </section>

      <Dialog open={detalheAberto} onOpenChange={setDetalheAberto}>
        <DialogContent className="bg-white rounded-xl max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {detalhe ? `Parâmetros do laudo #${detalhe.id}` : 'Carregando parâmetros...'}
            </DialogTitle>
          </DialogHeader>

          {carregandoDetalhe || !detalhe ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              <Loader2 size={24} className="animate-spin" />
              Buscando parâmetros salvos...
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="param-detail-grid">
                <div>
                  <strong>Cliente</strong>
                  {detalhe.cliente_codigo} - {detalhe.cliente_nome}
                </div>
                <div>
                  <strong>Tabela / Modelo</strong>
                  {detalhe.tabela_nome}
                </div>
                <div>
                  <strong>Produto / Farinha</strong>
                  {detalhe.produto} ({detalhe.farinha})
                </div>
                <div>
                  <strong>Operador</strong>
                  {detalhe.operador}
                </div>
                <div>
                  <strong>Data do Lote</strong>
                  {formatarData(detalhe.lote)}
                  {detalhe.lote2 ? ` / ${formatarData(detalhe.lote2)}` : ''}
                </div>
                <div>
                  <strong>Emissão / Validade</strong>
                  {formatarData(detalhe.emissao)} · {detalhe.validade}
                </div>
              </div>

              <div>
                <div className="section-label" style={{ marginBottom: 10 }}>
                  <span>{detalhe.parametros.length}</span> Parâmetros gerados e armazenados
                </div>
                <div className="param-table-wrap">
                  <table className="param-table">
                    <thead>
                      <tr>
                        <th>Parâmetro</th>
                        <th>Célula</th>
                        <th>Valor gerado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detalhe.parametros.length === 0 ? (
                        <tr>
                          <td colSpan={3} style={{ textAlign: 'center', color: '#9c9085' }}>
                            Nenhum parâmetro registrado.
                          </td>
                        </tr>
                      ) : (
                        detalhe.parametros.map((p, idx) => (
                          <tr key={`${p.posicao}-${idx}`}>
                            <td style={{ fontWeight: 600 }}>{p.nome}</td>
                            <td><span className="param-cell-badge">{p.posicao}</span></td>
                            <td style={{ fontWeight: 700 }}>{p.valor}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="dialog-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, color: '#9b9187', alignSelf: 'center' }}>
                  Emitido em {formatarDataHora(detalhe.criado_em)}
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={!detalhe.pode_reimprimir || Boolean(acaoId)}
                    onClick={() => handleExcel(detalhe)}
                  >
                    <FileSpreadsheet size={14} /> Baixar Excel
                  </button>
                  <button
                    type="button"
                    className="btn-outline"
                    disabled={!detalhe.pode_reimprimir || Boolean(acaoId)}
                    onClick={() => handlePdf(detalhe, true)}
                  >
                    <Download size={14} /> Baixar PDF
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ minHeight: 38, padding: '0 14px' }}
                    disabled={!detalhe.pode_reimprimir || Boolean(acaoId)}
                    onClick={() => handlePdf(detalhe, false)}
                  >
                    {acaoId === `pdf-print-${detalhe.id}` ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                    Reimprimir PDF
                  </button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
