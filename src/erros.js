/** Erro cuja mensagem pode ser mostrada para quem está usando a página. */
export class ErroDeUso extends Error {
  constructor(mensagem, status = 502) {
    super(mensagem);
    this.status = status;
  }
}
