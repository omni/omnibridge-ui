import { Contract, utils } from 'ethers';

import { logError } from './helpers';
import { getEthersProvider } from './providers';

// Note: Chainalysis stopped updating its public on-chain oracle in March 2026.
// Set REACT_APP_SANCTIONS_API_URL (e.g. https://eaglevirtual.com) to check via
// an HTTPS sanctions API instead, or REACT_APP_SANCTIONS_ORACLE_ADDRESS to
// point at another maintained isSanctioned(address) contract.
const DEFAULT_CHAINALYSIS_ORACLE_CONTRACT_ADDRESS =
  '0x40c57923924b5c5c5455c48d93317139addac8fb';
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SANCTIONS_API_TIMEOUT_MS = 5000;

export const checkSanctionedViaApi = async (address, apiUrl) => {
  let base;
  try {
    base = new URL(String(apiUrl || '').trim());
  } catch {
    throw new Error('Invalid REACT_APP_SANCTIONS_API_URL');
  }
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw new Error(
      'REACT_APP_SANCTIONS_API_URL must use https without embedded credentials',
    );
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  const endpoint = new URL(base.origin);
  endpoint.pathname = `${basePath}/v1/check/${encodeURIComponent(address)}`;
  endpoint.searchParams.set('only', 'sanctions');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SANCTIONS_API_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint.toString(), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Sanctions API HTTP ${res.status}`);
    const data = await res.json();
    if (data?.sanctions?.complete !== true) {
      throw new Error('Sanctions API returned incomplete coverage');
    }
    const status = data.sanctions.status;
    if (status === 'SANCTIONED') return true;
    if (status === 'NONE' || status === 'UNSANCTIONED') return false;
    throw new Error('Sanctions API returned unrecognized status');
  } finally {
    clearTimeout(timer);
  }
};

export const isSanctionedByChainalysis = async address => {
  const apiUrl = (process.env.REACT_APP_SANCTIONS_API_URL || '').trim();
  if (apiUrl) {
    try {
      return await checkSanctionedViaApi(address, apiUrl);
    } catch (error) {
      logError('Sanctions API Error:', error);
      throw error;
    }
  }

  const customOracle = (
    process.env.REACT_APP_SANCTIONS_ORACLE_ADDRESS || ''
  ).trim();
  const oracleAddress = EVM_ADDRESS_RE.test(customOracle)
    ? customOracle
    : DEFAULT_CHAINALYSIS_ORACLE_CONTRACT_ADDRESS;

  const provider = await getEthersProvider(1);
  const abi = new utils.Interface([
    'function isSanctioned(address) view returns (bool)',
  ]);
  const oracle = new Contract(oracleAddress, abi, provider);
  let isSanctioned = false;
  try {
    isSanctioned = await oracle.isSanctioned(address);
  } catch (error) {
    logError('Chainalysis Oracle Error:', error);
  }
  return isSanctioned;
};
