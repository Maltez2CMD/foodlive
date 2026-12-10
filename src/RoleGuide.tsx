import './role-guide.css';

const tips: Record<string, string[]> = {
  SUPER_ADMIN: ['Abra Restaurantes para cadastrar um estabelecimento e vincular seu proprietário.', 'Use os módulos de plataforma para acompanhar acessos, cobranças e suporte.'],
  PROPRIETARIO: ['Cadastre produtos no Cardápio e organize setores e mesas em Configurações.', 'Abra o caixa em Recebimentos para registrar pagamentos e fechar contas pelo menu Comandas.'],
  GERENTE: ['Abra Comandas para acompanhar pedidos e contas aguardando pagamento.', 'Use Produção para acompanhar o preparo.'],
  GARCOM: ['Toque numa mesa aberta e use + ao lado do produto para lançar rapidamente.', 'Abra o carrinho flutuante para revisar e enviar. Toque no sino para conferir os avisos de pedidos.'],
  COZINHA: ['Confira a mesa, quantidade, adicionais e observações.', 'Toque em Iniciar preparo e depois em Marcar pronto.'],
  BAR: ['Confira a mesa e as observações de cada bebida.', 'Marque o preparo e avise quando o item estiver pronto.'],
  BALCAO: ['Abra um turno em Recebimentos para registrar pagamentos.', 'Use Comandas para conferir o saldo, fechar a conta e imprimir o comprovante.'],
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
