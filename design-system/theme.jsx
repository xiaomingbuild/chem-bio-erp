import React from 'react';
import {ConfigProvider,App,Tag} from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {AuditOutlined,CalendarOutlined,CheckCircleOutlined,ClearOutlined,ClockCircleOutlined,CloseCircleOutlined,CreditCardOutlined,EditOutlined,ExperimentOutlined,FileSearchOutlined,InboxOutlined,InfoCircleOutlined,LockOutlined,QuestionCircleOutlined,RollbackOutlined,SafetyCertificateOutlined,StopOutlined,ToolOutlined,WalletOutlined,WarningOutlined} from '@ant-design/icons';
const Icons={AuditOutlined,CalendarOutlined,CheckCircleOutlined,ClearOutlined,ClockCircleOutlined,CloseCircleOutlined,CreditCardOutlined,EditOutlined,ExperimentOutlined,FileSearchOutlined,InboxOutlined,InfoCircleOutlined,LockOutlined,QuestionCircleOutlined,RollbackOutlined,SafetyCertificateOutlined,StopOutlined,ToolOutlined,WalletOutlined,WarningOutlined};
import tokens from './tokens.json';
import './tokens.css';
export {tokens};
function SelectChevron(){return <svg className="cb-select-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"/></svg>}
export function Theme({children,compact=false}){return <ConfigProvider button={{autoInsertSpace:false}} select={{suffixIcon:<SelectChevron/>}} locale={zhCN} componentSize={compact?'small':'middle'} theme={{token:tokens.token,cssVar:{key:'cb-theme'},components:tokens.components}}><App message={{maxCount:1,duration:2}}>{children}</App></ConfigProvider>}
// An empty value is shown as a dash rather than a blank tag carrying only an icon.
export function Status({value}){if(value===undefined||value===null||value===''||value==='—')return '—';const s=tokens.states[value]||{color:'default',icon:'InfoCircleOutlined'};const Icon=Icons[s.icon];return <Tag color={s.color} icon={Icon?<Icon/>:null}>{value}</Tag>}
