import { Component } from 'react';
import type { ReactNode } from 'react';

export class ViewRecovery extends Component<{children:ReactNode; resetKey?:string},{failed:boolean}> {
  state={failed:false};

  static getDerivedStateFromError(){return {failed:true};}

  componentDidUpdate(previous:{resetKey?:string}) {
    if(this.state.failed&&previous.resetKey!==this.props.resetKey)this.setState({failed:false});
  }

  render(){
    if(!this.state.failed)return this.props.children;
    return <section className="formcard" role="alert">
      <h2>Não foi possível abrir esta tela</h2>
      <p>Tente abrir o painel novamente. Se o erro continuar, atualize a página.</p>
      <div className="operation-actions"><button type="button" onClick={()=>this.setState({failed:false})}>Tentar novamente</button><button type="button" className="ghost" onClick={()=>location.reload()}>Atualizar página</button></div>
    </section>;
  }
}
