"use strict";

/**
 * Tradução do que o Omie devolve nas listas de referência para os campos das
 * models Categoria, ContaCorrente e CondicaoPagamento.
 *
 * Os nomes de campo de cada resposta seguem a Central Taça (fanaia/taca-nfse-omie),
 * que já os validou contra a API real — inclusive os apelidos alternativos que o
 * Omie devolve conforme o endpoint (`nCodCC` vs `codigo_conta_corrente`, por
 * exemplo). Cada função é pura: recebe um registro, devolve um documento.
 */

/** Primeiro valor preenchido — o Omie alterna nomes de campo entre endpoints. */
function primeiro(...valores) {
  for (const valor of valores) {
    if (valor !== undefined && valor !== null && String(valor).trim() !== "") return valor;
  }
  return "";
}

function sim(valor) {
  return ["S", "SIM", "TRUE", "1"].includes(String(valor || "").trim().toUpperCase());
}

function inativo(valor) {
  return sim(valor) || String(valor || "").trim().toUpperCase() === "INATIVO";
}

function texto(valor, tamanho) {
  const limpo = String(valor ?? "").trim();
  return tamanho ? limpo.slice(0, tamanho) : limpo;
}

/** `ListarCategorias` — geral/categorias/ (itens em `categoria_cadastro`). */
function mapearCategoria(registro = {}) {
  const codigo = texto(primeiro(registro.codigo, registro.cCodigo), 20);
  if (!codigo) throw new Error("Categoria do Omie sem código.");
  const estaInativa = inativo(primeiro(registro.conta_inativa, registro.inativo));
  const totalizadora = sim(registro.totalizadora);
  const escondida = sim(registro.nao_exibir);
  return {
    codigo,
    descricao: texto(primeiro(registro.descricao, registro.descricao_padrao, codigo), 120),
    natureza: texto(registro.natureza, 20),
    tipoCategoria: texto(registro.tipo_categoria, 20),
    totalizadora: totalizadora ? "S" : "N",
    // Totalizadora agrupa filhas e não aceita lançamento; oculta o Omie não mostra.
    selecionavel: !estaInativa && !totalizadora && !escondida,
    status: estaInativa ? "inativo" : "ativo",
    sincronizadoEm: new Date(),
  };
}

/** `ListarContasCorrentes` — geral/contacorrente/ (itens em `ListarContasCorrentes`). */
function mapearContaCorrente(registro = {}) {
  const codigo = Number(primeiro(registro.nCodCC, registro.codigo_conta_corrente, registro.codigo, 0));
  if (!(codigo > 0)) throw new Error("Conta corrente do Omie sem nCodCC.");
  return {
    codigo,
    descricao: texto(primeiro(registro.descricao, registro.cDescricao, `Conta ${codigo}`), 120),
    tipo: texto(primeiro(registro.tipo_conta_corrente, registro.cTipo), 20),
    codigoBanco: texto(primeiro(registro.codigo_banco, registro.cCodBanco), 10),
    status: inativo(primeiro(registro.inativo, registro.cInativo)) ? "inativo" : "ativo",
    sincronizadoEm: new Date(),
  };
}

/** `ListarFormasPagVendas` — produtos/formaspagvendas/ (itens em `cadastros`). */
function mapearCondicaoPagamento(registro = {}) {
  const codigo = texto(primeiro(registro.cCodigo, registro.nCodigo), 3);
  if (!codigo) throw new Error("Condição de pagamento do Omie sem código.");
  return {
    codigo,
    descricao: texto(primeiro(registro.cDescricao, codigo), 120),
    numeroParcelas: Number(primeiro(registro.nQtdeParc, 0)) || 0,
    listaParcelas: texto(registro.cListaParc, 200),
    diasParcela: Number(primeiro(registro.nDiasParc, 0)) || 0,
    status: inativo(registro.cInativo) ? "inativo" : "ativo",
    sincronizadoEm: new Date(),
  };
}

module.exports = {
  primeiro,
  sim,
  inativo,
  mapearCategoria,
  mapearContaCorrente,
  mapearCondicaoPagamento,
};
