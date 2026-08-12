"use strict";

/**
 * omie-de-mentira — servidor HTTP que fala o protocolo do Omie.
 *
 * Existe para que a integração seja PROVADA e não apenas plausível: o Core manda
 * as chamadas de verdade (fila, retentativa, credenciais, paginação) e este
 * servidor responde como o Omie responderia. Ele também guarda tudo que recebeu,
 * então a prova consegue afirmar qual corpo exato saiu da Central.
 *
 * Não é mock de teste unitário: é o outro lado do fio.
 *
 *   node provas/omie-de-mentira.js [porta]     # sobe sozinho para inspeção
 *   const omie = require("./omie-de-mentira"); await omie.subir(4010);
 */
const http = require("node:http");

const APP_KEY = "chave-de-mentira";
const APP_SECRET = "segredo-de-mentira";

// Cadastros que o Omie "tem". O primeiro de cada lista é o caso interessante:
// categoria totalizadora (não pode receber lançamento) e conta inativa.
const CATEGORIAS = [
  { codigo: "1.01", descricao: "Receitas", natureza: "Receita", tipo_categoria: "Receita", totalizadora: "S", conta_inativa: "N" },
  { codigo: "1.01.03", descricao: "Venda de Mercadorias", natureza: "Receita", tipo_categoria: "Receita", totalizadora: "N", conta_inativa: "N" },
  { codigo: "1.01.09", descricao: "Venda de Serviços", natureza: "Receita", tipo_categoria: "Receita", totalizadora: "N", conta_inativa: "N" },
  { codigo: "2.99.99", descricao: "Categoria Desativada", natureza: "Despesa", tipo_categoria: "Despesa", totalizadora: "N", conta_inativa: "S" },
];
const CONTAS_CORRENTES = [
  { nCodCC: 11850365, descricao: "Banco do Brasil - CC 1234-5", tipo_conta_corrente: "CX", codigo_banco: "001", inativo: "N" },
  { nCodCC: 11850366, descricao: "Caixa Interno", tipo_conta_corrente: "CX", codigo_banco: "", inativo: "N" },
  { nCodCC: 11850367, descricao: "Conta Encerrada", tipo_conta_corrente: "CC", codigo_banco: "341", inativo: "S" },
];
const CONDICOES_PAGAMENTO = [
  { cCodigo: "999", cDescricao: "Parcelamento personalizado", nQtdeParc: 0, cListaParc: "", nDiasParc: 0 },
  { cCodigo: "000", cDescricao: "À vista", nQtdeParc: 1, cListaParc: "0", nDiasParc: 0 },
  { cCodigo: "030", cDescricao: "30 dias", nQtdeParc: 1, cListaParc: "30", nDiasParc: 30 },
];

function paginar(itens, param = {}, chaveItens, chavePagina = "pagina", chaveTamanho = "registros_por_pagina") {
  const pagina = Number(param[chavePagina] || 1);
  const tamanho = Number(param[chaveTamanho] || 100);
  const inicio = (pagina - 1) * tamanho;
  return {
    pagina,
    total_de_paginas: Math.max(1, Math.ceil(itens.length / tamanho)),
    registros: Math.min(tamanho, Math.max(0, itens.length - inicio)),
    total_de_registros: itens.length,
    [chaveItens]: itens.slice(inicio, inicio + tamanho),
  };
}

function criarServidor() {
  const recebidas = [];
  // O Omie recusa duplicidade pelo código de integração; aqui é igual.
  const clientesPorIntegracao = new Map();
  const produtosPorIntegracao = new Map();
  const pedidosPorIntegracao = new Map();
  let proximoId = 3792227;

  const servidor = http.createServer((req, res) => {
    let corpo = "";
    req.on("data", (parte) => { corpo += parte; });
    req.on("end", () => {
      let entrada = {};
      try { entrada = JSON.parse(corpo || "{}"); } catch { /* corpo inválido */ }
      const param = (entrada.param || [])[0] || {};
      const registro = { url: req.url, call: entrada.call, param, recebidoEm: new Date().toISOString() };
      recebidas.push(registro);

      const responder = (status, dados) => {
        registro.resposta = dados;
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(dados));
      };

      if (entrada.app_key !== APP_KEY || entrada.app_secret !== APP_SECRET) {
        return responder(401, { faultcode: "SOAP-ENV:Client-401", faultstring: "App Key inválida." });
      }

      switch (entrada.call) {
        case "ListarClientes":
          return responder(200, paginar([], param, "clientes_cadastro"));
        case "ListarCategorias":
          return responder(200, paginar(CATEGORIAS, param, "categoria_cadastro"));
        case "ListarContasCorrentes":
          return responder(200, paginar(CONTAS_CORRENTES, param, "ListarContasCorrentes"));
        case "ListarFormasPagVendas":
          return responder(200, paginar(CONDICOES_PAGAMENTO, param, "cadastros"));

        case "IncluirCliente": {
          const chave = String(param.codigo_cliente_integracao || "");
          if (!chave) return responder(500, { faultstring: "codigo_cliente_integracao obrigatório." });
          if (!clientesPorIntegracao.has(chave)) clientesPorIntegracao.set(chave, { id: proximoId++, param });
          const existente = clientesPorIntegracao.get(chave);
          return responder(200, {
            codigo_cliente_omie: existente.id,
            codigo_cliente_integracao: chave,
            descricao_status: "Cliente cadastrado com sucesso!",
          });
        }
        case "IncluirProduto": {
          const chave = String(param.codigo_produto_integracao || "");
          if (!chave) return responder(500, { faultstring: "codigo_produto_integracao obrigatório." });
          if (!produtosPorIntegracao.has(chave)) produtosPorIntegracao.set(chave, { id: proximoId++, param });
          return responder(200, {
            codigo_produto: produtosPorIntegracao.get(chave).id,
            codigo_produto_integracao: chave,
            descricao_status: "Produto cadastrado com sucesso!",
          });
        }
        case "IncluirPedido": {
          const chave = String(param.cabecalho?.codigo_pedido_integracao || "");
          if (!chave) return responder(500, { faultstring: "codigo_pedido_integracao obrigatório." });
          if (pedidosPorIntegracao.has(chave)) {
            // É assim que o Omie reage a reenvio: recusa em vez de duplicar.
            return responder(500, {
              faultcode: "SOAP-ENV:Client-101",
              faultstring: `ERROR: Já existe um Pedido de Venda com o Código de Integração [${chave}]`,
            });
          }
          pedidosPorIntegracao.set(chave, { id: proximoId++, param });
          return responder(200, {
            codigo_pedido: pedidosPorIntegracao.get(chave).id,
            codigo_pedido_integracao: chave,
            codigo_status: "0",
            descricao_status: "Pedido de venda incluído com sucesso!",
          });
        }
        default:
          return responder(500, { faultstring: `Chamada não implementada no Omie de mentira: ${entrada.call}` });
      }
    });
  });

  return {
    servidor,
    recebidas,
    credenciais: { appKey: APP_KEY, appSecret: APP_SECRET },
    chamadas: (call) => recebidas.filter((item) => item.call === call),
    limpar: () => { recebidas.length = 0; },
    catalogo: { CATEGORIAS, CONTAS_CORRENTES, CONDICOES_PAGAMENTO },
  };
}

async function subir(porta = 4010) {
  const instancia = criarServidor();
  await new Promise((resolve) => instancia.servidor.listen(porta, "127.0.0.1", resolve));
  return {
    ...instancia,
    porta,
    baseUrl: `http://127.0.0.1:${porta}`,
    parar: () => new Promise((resolve) => instancia.servidor.close(resolve)),
  };
}

if (require.main === module) {
  const porta = Number(process.argv[2] || 4010);
  subir(porta).then((instancia) => {
    console.log(`Omie de mentira em ${instancia.baseUrl} (app_key=${APP_KEY})`);
  });
}

module.exports = { subir, criarServidor, APP_KEY, APP_SECRET };
