"use strict";

/**
 * Corpos das chamadas de escrita no Omie, montados só com o que a Central guarda.
 *
 * Regra: nada é inventado aqui. Todo campo sai de um dado do domínio — se ele
 * não existe, a montagem falha com uma mensagem que diz qual campo falta, em vez
 * de mandar um payload incompleto e receber um erro genérico do Omie.
 */

/** O Omie recebe data como dd/mm/aaaa. As datas são gravadas em UTC 00:00. */
function dataBr(valor) {
  if (!valor) return "";
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return "";
  const dia = String(data.getUTCDate()).padStart(2, "0");
  const mes = String(data.getUTCMonth() + 1).padStart(2, "0");
  return `${dia}/${mes}/${data.getUTCFullYear()}`;
}

function exigir(valor, campo, contexto) {
  const vazio = valor === undefined || valor === null || String(valor).trim() === "";
  if (vazio) throw new Error(`${contexto} sem ${campo}: o Omie recusaria a chamada.`);
  return valor;
}

/** `IncluirCliente` / `AlterarCliente` — geral/clientes/. */
function montarCliente(cliente = {}) {
  const ctx = `Cliente ${cliente.codigoIntegracao || cliente._id || ""}`.trim();
  const corpo = {
    codigo_cliente_integracao: exigir(cliente.codigoIntegracao, "código de integração", ctx),
    razao_social: exigir(cliente.razaoSocial, "razão social", ctx),
  };
  // Os demais campos só entram quando preenchidos: o Omie os exige para emitir
  // NF-e, e a guarda da etapa 50 é quem cobra isso — não o cadastro.
  const opcionais = {
    cnpj_cpf: cliente.cnpjCpf,
    nome_fantasia: cliente.nomeFantasia,
    email: cliente.email,
    endereco: cliente.endereco,
    endereco_numero: cliente.enderecoNumero,
    complemento: cliente.complemento,
    bairro: cliente.bairro,
    cidade: cliente.cidade,
    estado: cliente.estado,
    cep: cliente.cep,
    codigo_pais: cliente.codigoPais,
    optante_simples_nacional: cliente.optanteSimplesNacional,
    contribuinte: cliente.contribuinte,
  };
  for (const [tag, valor] of Object.entries(opcionais)) {
    if (valor !== undefined && valor !== null && String(valor).trim() !== "") corpo[tag] = valor;
  }
  if (cliente.omieId) corpo.codigo_cliente_omie = Number(cliente.omieId);
  return corpo;
}

/** `IncluirProduto` / `AlterarProduto` — geral/produtos/. */
function montarProduto(produto = {}) {
  const ctx = `Produto ${produto.codigo || produto.codigoIntegracao || ""}`.trim();
  const corpo = {
    codigo_produto_integracao: exigir(produto.codigoIntegracao, "código de integração", ctx),
    codigo: exigir(produto.codigo, "código", ctx),
    descricao: exigir(produto.descricao, "descrição", ctx),
    unidade: exigir(produto.unidade, "unidade", ctx),
    ncm: exigir(produto.ncm, "NCM", ctx),
    valor_unitario: Number(exigir(produto.valorUnitario, "valor unitário", ctx)),
  };
  if (produto.omieId) corpo.codigo_produto = Number(produto.omieId);
  return corpo;
}

/**
 * `IncluirPedido` — produtos/pedido/.
 *
 * `lista_parcelas` só entra na condição 999, que é a única que não depende de
 * forma de pagamento cadastrada no tenant; nas outras, o Omie gera as parcelas.
 */
function montarPedido({ pedido = {}, itens = [], parcelas = [] } = {}) {
  const ctx = `Pedido ${pedido.codigoIntegracao || pedido._id || ""}`.trim();
  if (!itens.length) throw new Error(`${ctx} sem itens: o Omie recusaria a chamada.`);

  const cabecalho = {
    codigo_pedido_integracao: exigir(pedido.codigoIntegracao, "código de integração", ctx),
    codigo_cliente: Number(exigir(pedido.clienteOmieId, "cliente sincronizado no Omie", ctx)),
    data_previsao: exigir(dataBr(pedido.dataPrevisao), "previsão de faturamento", ctx),
    etapa: exigir(pedido.etapa, "etapa", ctx),
    codigo_parcela: exigir(pedido.codigoParcela, "condição de pagamento", ctx),
  };
  if (String(pedido.codigoParcela) === "999") {
    cabecalho.qtde_parcelas = Number(exigir(pedido.qtdeParcelas, "quantidade de parcelas", ctx));
  }

  const det = itens.map((item, indice) => {
    const ctxItem = `${ctx}, item ${item.codigoItemIntegracao || indice + 1}`;
    return {
      ide: { codigo_item_integracao: String(exigir(item.codigoItemIntegracao, "código de integração", ctxItem)) },
      produto: {
        codigo_produto: Number(exigir(item.produtoOmieId, "produto sincronizado no Omie", ctxItem)),
        quantidade: Number(exigir(item.quantidade, "quantidade", ctxItem)),
        valor_unitario: Number(exigir(item.valorUnitario, "valor unitário", ctxItem)),
      },
    };
  });

  const corpo = {
    cabecalho,
    det,
    informacoes_adicionais: {
      codigo_categoria: exigir(pedido.codigoCategoria, "categoria", ctx),
      codigo_conta_corrente: Number(exigir(pedido.codigoContaCorrente, "conta corrente", ctx)),
      consumidor_final: exigir(pedido.consumidorFinal, "consumidor final", ctx),
    },
  };

  if (String(pedido.codigoParcela) === "999") {
    const ordenadas = [...parcelas].sort((a, b) => Number(a.numeroParcela) - Number(b.numeroParcela));
    if (!ordenadas.length) throw new Error(`${ctx} sem parcelas: a condição 999 exige a lista.`);
    corpo.lista_parcelas = {
      parcela: ordenadas.map((parcela) => {
        const ctxParcela = `${ctx}, parcela ${parcela.numeroParcela}`;
        return {
          numero_parcela: Number(exigir(parcela.numeroParcela, "número", ctxParcela)),
          percentual: Number(exigir(parcela.percentual, "percentual", ctxParcela)),
          valor: Number(exigir(parcela.valor, "valor", ctxParcela)),
          data_vencimento: exigir(dataBr(parcela.dataVencimento), "vencimento", ctxParcela),
        };
      }),
    };
  }

  return corpo;
}

module.exports = { dataBr, exigir, montarCliente, montarProduto, montarPedido };
