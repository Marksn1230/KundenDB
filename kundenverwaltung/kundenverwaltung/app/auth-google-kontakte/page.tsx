import {connection} from 'next/server';
import Callback from './callback';

export default async function GoogleReturnPage() {
  // Render per request so the script nonce matches the response's CSP.
  await connection();
  return <main className="google-return"><section className="panel"><Callback/></section></main>;
}
