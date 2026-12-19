const reportAccountMap = (accounts) => {
    const map = new Map();
    (accounts || []).forEach(a => { if (a && a.id && !map.has(a.id)) map.set(a.id, a); });
    return map;
};
const reportRawBalances = (transactions, dateStr) => {
    const balances = new Map();
    (transactions || []).forEach(tx => {
        if (!tx || tx.date > dateStr) return;
        (tx.debits || []).forEach(d => { if (d && d.account_id) balances.set(d.account_id, (balances.get(d.account_id) || 0) + (Number(d.amount) || 0)); });
        (tx.credits || []).forEach(c => { if (c && c.account_id) balances.set(c.account_id, (balances.get(c.account_id) || 0) - (Number(c.amount) || 0)); });
    });
    return balances;
};
const reportSignedBalance = (account, raw) => account && (account.type === 'Asset' || account.type === 'Expense') ? raw : -raw;
const calculateBalanceAsOf = (accounts, transactions, accId, dateStr) => {
    const account = reportAccountMap(accounts).get(accId);
    return reportSignedBalance(account, reportRawBalances(transactions, dateStr).get(accId) || 0);
};

const calculateBalanceSheet = (accounts, transactions, investments, dateRates, endDate) => {
    const ed = endDate || '9999-12-31';
    const rawBalances = reportRawBalances(transactions, ed);
    const curAssts = [], nonCurAssts = [], liabs = [];
    let tAssets = 0, tLiab = 0, initEq = 0, retainedEarn = 0;
    (accounts || []).forEach(a => {
        if (!a) return;
        const rawBal = reportSignedBalance(a, rawBalances.get(a.id) || 0);
        const bal = (a.type === 'Asset' || a.type === 'Liability')
            ? rawBal * ((dateRates && dateRates[a.currency || 'TWD']) || 1) : rawBal;
        if (a.type === 'Asset') {
            if (!['1103','1201','1201-DEP'].includes(a.id)) {
                if (bal !== 0) curAssts.push({ name: a.name, amount: bal });
                tAssets += bal;
            }
        } else if (a.type === 'Liability') {
            if (bal !== 0) liabs.push({ name: a.name, amount: bal });
            tLiab += bal;
        } else if (a.id === '3101') initEq = bal;
        else if (a.type === 'Income') retainedEarn += bal;
        else if (a.type === 'Expense') retainedEarn -= bal;
    });
    let invBal = 0;
    (investments || []).forEach(i => {
        if (i) invBal += (Number(i.shares) || 0) * (Number(i.last_price) || 0) * ((dateRates && dateRates[i.currency || 'TWD']) || 1);
    });
    const accountMap = reportAccountMap(accounts);
    const balanceOf = id => reportSignedBalance(accountMap.get(id), rawBalances.get(id) || 0);
    if (invBal !== 0) {
        nonCurAssts.push({ name: '投資組合現值', amount: invBal });
        tAssets += invBal;
        retainedEarn += invBal - balanceOf('1103');
    }
    const faNet = balanceOf('1201') - Math.abs(balanceOf('1201-DEP'));
    if (faNet !== 0) { nonCurAssts.push({ name: '固定資產淨值', amount: faNet }); tAssets += faNet; }
    let fxGainLoss = tAssets - tLiab - initEq - retainedEarn;
    if (Math.abs(fxGainLoss) < 0.005) fxGainLoss = 0;
    retainedEarn += fxGainLoss;
    return {
        currentAssetsList: curAssts, nonCurrentAssetsList: nonCurAssts, liabList: liabs,
        currentAssets: curAssts.reduce((s,x)=>s+(x&&x.amount?x.amount:0),0),
        nonCurrentAssets: nonCurAssts.reduce((s,x)=>s+(x&&x.amount?x.amount:0),0),
        totalAssets: tAssets, totalLiab: tLiab, initialEquity: initEq,
        retainedEarnings: retainedEarn, totalEquity: initEq + retainedEarn, fxGainLoss
    };
};

const calculateIncomeStatement = (accounts, transactions, startDate, endDate) => {
    const sd = startDate || '0000-00-00', ed = endDate || '9999-12-31';
    const rev = {}, exp = {}, txById = new Map(), accountMap = reportAccountMap(accounts);
    (transactions || []).forEach(tx => { if (tx && tx.id) txById.set(tx.id, tx); });
    (transactions || []).forEach(tx => {
        if (!tx || tx.date < sd || tx.date > ed || tx.is_refunded) return;
        if (tx.is_refund && tx.ref_tx_id && (!txById.has(tx.ref_tx_id) || txById.get(tx.ref_tx_id).is_refunded)) return;
        (tx.credits || []).forEach(c => {
            const a = c && accountMap.get(c.account_id); if (!a) return;
            if (a.type === 'Income') rev[a.name] = (rev[a.name] || 0) + Number(c.amount);
            if (a.type === 'Expense') exp[a.name] = (exp[a.name] || 0) - Number(c.amount);
        });
        (tx.debits || []).forEach(d => {
            const a = d && accountMap.get(d.account_id); if (!a) return;
            if (a.type === 'Income') rev[a.name] = (rev[a.name] || 0) - Number(d.amount);
            if (a.type === 'Expense') exp[a.name] = (exp[a.name] || 0) + Number(d.amount);
        });
    });
    const totalRev = Object.values(rev).reduce((a,b)=>a+b,0);
    const totalExp = Object.values(exp).reduce((a,b)=>a+b,0);
    return { rev, exp, totalRev, totalExp, net: totalRev - totalExp };
};

const calculateCashFlow = (accounts, transactions, startDate, endDate, dateRates) => {
    const sd = startDate || '0000-00-00', ed = endDate || '9999-12-31';
    let op = 0, inv = 0, fin = 0;
    const accountMap = reportAccountMap(accounts);
    const isCashAcc = id => {
        const a = accountMap.get(id);
        return !!(a && a.type === 'Asset' && !a.is_contra && !['1103','1201','1104'].includes(a.id));
    };
    const sdObj = new Date(sd); sdObj.setDate(sdObj.getDate() - 1);
    const prevD = sdObj.toISOString().split('T')[0];
    let startCash = 0, endCash = 0;
    (transactions || []).forEach(tx => {
        if (!tx) return;
        const addBalanceCash = (entry, sign) => {
            if (!entry || !isCashAcc(entry.account_id)) return;
            const a = accountMap.get(entry.account_id);
            const amount = sign * (Number(entry.amount) || 0) * ((dateRates && dateRates[(a && a.currency) || 'TWD']) || 1);
            if (tx.date <= prevD) startCash += amount;
            if (tx.date <= ed) endCash += amount;
        };
        (tx.debits || []).forEach(d => addBalanceCash(d, 1));
        (tx.credits || []).forEach(c => addBalanceCash(c, -1));
        if (tx.date < sd || tx.date > ed) return;
        let cashChange = 0;
        const addCash = (entry, sign) => {
            if (!entry || !isCashAcc(entry.account_id)) return;
            const a = accountMap.get(entry.account_id);
            cashChange += sign * Number(entry.amount) * ((dateRates && dateRates[(a && a.currency) || 'TWD']) || 1);
        };
        (tx.debits || []).forEach(d => addCash(d, 1));
        (tx.credits || []).forEach(c => addCash(c, -1));
        if (cashChange === 0) return;
        let allocated = 0;
        const classify = (entry, sign) => {
            if (!entry) return;
            const a = accountMap.get(entry.account_id);
            if (!a || isCashAcc(entry.account_id)) return;
            const rate = (a.type === 'Asset' || a.type === 'Liability') ? ((dateRates && dateRates[a.currency || 'TWD']) || 1) : 1;
            const cashPart = -sign * (Number(entry.amount) || 0) * rate;
            const isCard = a.type === 'Liability' && (a.billing_day || /信用卡|卡費/.test(a.name || ''));
            if (['1103','1201','1201-DEP','4201','4202'].includes(a.id) || (a.type === 'Asset' && a.id !== '1104')) inv += cashPart;
            else if (a.type === 'Equity' || (a.type === 'Liability' && !isCard)) fin += cashPart;
            else op += cashPart;
            allocated += cashPart;
        };
        (tx.debits || []).forEach(d => classify(d, 1));
        (tx.credits || []).forEach(c => classify(c, -1));
        const residual = cashChange - allocated;
        if (Math.abs(residual) >= 0.005) op += residual;
    });
    return { op, inv, fin, net: op + inv + fin, startCash, endCash };
};
