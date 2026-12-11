'use client';

import PayoutSettings from '../orders/PayoutSettings';
import { useSignedInUser } from '../../../lib/useSignedInUser';

export default function PayoutsClient() {
  const { user, checked, api, signIn } = useSignedInUser();
  if (checked && !user) return <div className="orders-empty"><h1>Payouts</h1><p>Sign in to see how you get paid.</p><button className="button-primary" type="button" onClick={() => signIn('/sell/payouts')}>Sign in</button></div>;
  return <div className="orders-wrap"><div className="page-head-row"><h1>Payouts</h1></div>{user && <PayoutSettings api={api} />}</div>;
}
