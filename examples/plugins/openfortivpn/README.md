# FortiGate VPN no Orca

Requer Orca/OrcaBrains desktop 1.4.259 ou posterior e um workspace local. No Fedora, instale os
pacotes `openfortivpn`, `iproute` e `sudo` e configure `/etc/openfortivpn/config` com os dados
da sua VPN.

Na raiz deste repositório, rode `orca plugin install ./examples/plugins/openfortivpn` com o CLI
do seu Orca. Revise o acesso exibido e use o comando de aprovação que o CLI imprimir. A instalação
local aparece em **Configurações → Plugins** como **FortiGate VPN** (`local.openfortivpn`).
Para acompanhar a pasta de desenvolvimento, use **Plugins → Development folders…** e selecione
`examples/plugins/openfortivpn`.

## Conexão

1. Abra o painel **FortiGate VPN** na barra lateral direita e clique em **Conectar**.
2. No terminal **FortiGate VPN**, informe a senha do sudo e conclua a autenticação da VPN. O processo
   fica em primeiro plano no terminal. Use **Ver terminal** para voltar ao log enquanto ele roda.
3. Clique em **Atualizar estado da VPN e das rotas**. O painel detecta interfaces `pppN` ativas
   no computador, inclusive conexões abertas por outro programa.
4. Clique em **Desconectar** para fechar o terminal dedicado do plugin e encerrar o processo. Para
   uma conexão aberta por fora, encerre-a no programa ou terminal de origem.

## Rotas fora da VPN

1. Salve os endereços IPv4, IPv6 ou redes CIDR que devem passar pelo gateway local. O limite é de
   20 destinos salvos. Um CIDR é convertido para o endereço da rede do prefixo.
2. Clique em **Aplicar rotas** depois de conectar e confirme o sudo no terminal **Rotas FortiGate VPN**.
   Confira o resultado no terminal. A descoberta roda a cada aplicação e usa a rota padrão ativa
   de menor métrica na tabela principal, por família, via uma interface Ethernet ou Wi-Fi com gateway.
   Se o gateway mudar ou se você trocar de rede, aplique novamente.
3. Atualize o painel. Em **Rotas instaladas**, cada entrada mostra o gateway e a interface. Use
   **Remover rota instalada** para retirá-la do sistema. A lixeira da lista de destinos edita apenas
   a lista salva. As rotas adicionadas permanecem no sistema ao desconectar enquanto o Linux as mantiver.

O primeiro registro usa `ip route add`. Reaplicar usa `ip route replace` nas rotas do plugin.
O plugin reserva o protocolo numérico `242` na tabela principal para identificá-las. Se já houver
uma rota para o mesmo prefixo com outro protocolo, a aplicação recusa o destino. Se algum comando
falhar no terminal, os posteriores param e as alterações anteriores permanecem visíveis após atualizar.

## Verificação

```sh
pnpm test tests/tools/openfortivpn-routes.test.mjs --maxWorkers=2
orca plugin check ./examples/plugins/openfortivpn
```

Os testes usam exemplos de redes e comparam os argumentos construídos, sem executar sudo ou abrir
uma VPN. Em uma rede de teste, verifique o login, a interface PPP, a saída por gateway físico
(`ip route get 43.157.169.21`, para esse destino), a reaplicação após trocar de rede, a remoção
da rota e a desconexão.
