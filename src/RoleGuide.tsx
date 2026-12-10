import './role-guide.css';

const tips: Record<string, string[]> = {
  SUPER_ADMIN: ['Abra Restaurantes para cadastrar um estabelecimento e vincular seu proprietário.', 'Use os módulos de plataforma para acompanhar acessos, cobranças e suporte.'],
  PROPRIETARIO: ['Cadastre produtos, setores e mesas para organizar o atendimento.', 'Use Funcionários para criar os acessos da equipe e Vendas e relatórios para acompanhar os resultados.'],
  GERENTE: ['Use a Central de pedidos para acompanhar e atualizar o preparo.', 'Consulte a gestão de mesas e o caixa para identificar contas que precisam de atenção.'],
  GARCOM: ['Toque numa mesa aberta e use + ao lado do produto para lançar rapidamente.', 'Abra o carrinho flutuante para revisar e enviar. Toque no sino para conferir os avisos de pedidos.'],
  COZINHA: ['Confira a mesa, quantidade e adicionais.', 'Toque em Iniciar preparo e depois em Marcar pronto.'],
  BAR: ['Confira a fila do seu setor e as observações de cada item.', 'Marque o preparo e avise quando o item estiver pronto.'],
  BALCAO: ['Use a fila para localizar os itens prontos e o garçom responsável.', 'Quem lançou o pedido confirma a entrega na própria tela.'],
  CAIXA: ['Abra o turno antes de operar o caixa.', 'Abra a comanda pela fila de fechamento e confira o saldo antes de registrar o pagamento.'],
};

export function RoleGuide({ role, label }: { role:string; label:string }) {
  return <div className="role-guide">
    <div className="role-guide-identity"><span className="role-guide-label">Perfil ativo</span><strong>{label}</strong></div>
    <details className="role-guide-tips"><summary>Como usar</summary>
      <ul>{(tips[role]??[]).map(tip=><li key={tip}>{tip}</li>)}</ul>
    </details>
  </div>;
}
