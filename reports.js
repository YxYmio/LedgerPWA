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

// 本機財務摘要：只認列 Income/Expense 科目，因此轉帳、投資買賣、貸款本金、
// 代墊應收款不算消費；分帳結算明細的 Expense 借方本來就只有自己份額。
const calculateFinancialSummary = (input) => {
    const opts = input || {};
    const accounts = opts.accounts || [], transactions = opts.transactions || [];
    const startDate = opts.startDate || '0000-00-00', endDate = opts.endDate || '9999-12-31';
    const accountMap = reportAccountMap(accounts);
    const txById = new Map();
    transactions.forEach(tx => { if (tx && tx.id) txById.set(tx.id, tx); });
    const parse = s => { const p = String(s || '').split('-').map(Number); return new Date(Date.UTC(p[0] || 1970, (p[1] || 1) - 1, p[2] || 1)); };
    const iso = d => d.toISOString().slice(0, 10);
    const start = parse(startDate), end = parse(endDate);
    const days = Math.max(1, Math.round((end - start) / 86400000) + 1);
    const priorEnd = new Date(start.getTime() - 86400000);
    const priorStart = new Date(priorEnd.getTime() - (days - 1) * 86400000);
    const periodStats = (sd, ed) => {
        let income = 0, expense = 0, dividends = 0, count = 0;
        const categories = {}, incomeCategories = {};
        let largest = null;
        transactions.forEach(tx => {
            if (!tx || tx.date < sd || tx.date > ed || tx.is_refunded || tx.is_rollover_opening) return;
            if (tx.is_refund && tx.ref_tx_id && (!txById.has(tx.ref_tx_id) || txById.get(tx.ref_tx_id).is_refunded)) return;
            let txExpense = 0, touched = false;
            const add = (entry, sign) => {
                const a = entry && accountMap.get(entry.account_id); if (!a) return;
                const amount = sign * (Number(entry.amount) || 0);
                if (a.type === 'Income') {
                    income += amount; touched = true;
                    const cat = a.category || a.name || '未分類';
                    incomeCategories[cat] = (incomeCategories[cat] || 0) + amount;
                    if (a.id === '4202') dividends += amount;
                } else if (a.type === 'Expense') {
                    expense += amount; txExpense += amount; touched = true;
                    const cat = a.category || a.name || '未分類';
                    categories[cat] = (categories[cat] || 0) + amount;
                }
            };
            (tx.credits || []).forEach(c => add(c, accountMap.get(c && c.account_id) && accountMap.get(c.account_id).type === 'Expense' ? -1 : 1));
            (tx.debits || []).forEach(d => add(d, accountMap.get(d && d.account_id) && accountMap.get(d.account_id).type === 'Expense' ? 1 : -1));
            if (touched) count++;
            if (txExpense > 0 && (!largest || txExpense > largest.amount)) {
                const firstExpense = (tx.debits || []).map(d => accountMap.get(d && d.account_id)).find(a => a && a.type === 'Expense');
                largest = { amount: txExpense, desc: String(tx.desc || '').replace(/#\S+/g, '').trim(), category: firstExpense ? (firstExpense.category || firstExpense.name || '未分類') : '未分類', date: tx.date };
            }
        });
        Object.keys(categories).forEach(k => { if (categories[k] <= 0) delete categories[k]; });
        Object.keys(incomeCategories).forEach(k => { if (incomeCategories[k] <= 0) delete incomeCategories[k]; });
        return { income, expense, net: income - expense, dividends, count, categories, incomeCategories, largest };
    };
    const current = periodStats(startDate, endDate);
    const prior = periodStats(iso(priorStart), iso(priorEnd));
    const topCategories = Object.keys(current.categories).map(category => {
        const amount = current.categories[category], previous = prior.categories[category] || 0;
        return { category, amount, share: current.expense > 0 ? Math.round(amount / current.expense * 1000) / 10 : 0,
            previous, change: amount - previous, changePct: previous > 0 ? Math.round((amount - previous) / previous * 100) : null };
    }).sort((a, b) => b.amount - a.amount);
    const biggestIncrease = topCategories.filter(x => x.change > 0).sort((a, b) => b.change - a.change)[0] || null;
    const months = Math.max(1, Math.round(days / 30.4375));
    const budgets = opts.budgets || {};
    let budgetLimit = 0, budgetSpent = 0; const overBudget = [];
    Object.keys(budgets).forEach(cat => {
        const monthly = Number(budgets[cat]) || 0; if (monthly <= 0) return;
        const limit = monthly * months, spent = current.categories[cat] || 0;
        budgetLimit += limit; budgetSpent += spent;
        if (spent > limit) overBudget.push({ category: cat, limit, spent, over: spent - limit });
    });
    overBudget.sort((a, b) => b.over - a.over);
    const trailingEnd = endDate < (opts.today || endDate) ? endDate : (opts.today || endDate);
    const trailingStart = iso(new Date(parse(trailingEnd).getTime() - 89 * 86400000));
    const trailing = periodStats(trailingStart, trailingEnd);
    const avgMonthlyNet = trailing.net / 3;
    const goals = (opts.savingsGoals || []).filter(g => g && Number(g.target) > 0).map(g => {
        const target = Number(g.target) || 0, saved = Number(g.saved) || 0, remaining = Math.max(0, target - saved);
        return { name: g.name || g.tag || '儲蓄目標', target, saved, remaining,
            pct: target > 0 ? Math.min(100, Math.round(saved / target * 100)) : 0,
            deadline: g.deadline || '', monthsToGoal: remaining > 0 && avgMonthlyNet > 0 ? Math.ceil(remaining / avgMonthlyNet) : (remaining === 0 ? 0 : null) };
    }).sort((a, b) => b.remaining - a.remaining);
    const rates = opts.currencyRates || { TWD: 1 };
    const bsEnd = calculateBalanceSheet(accounts, transactions, opts.investments || [], rates, endDate);
    const bsStart = calculateBalanceSheet(accounts, transactions, opts.investments || [], rates, iso(priorEnd));
    const netWorthEnd = bsEnd.totalAssets - bsEnd.totalLiab;
    const bookNetWorth = (dateStr) => {
        const raw = reportRawBalances(transactions, dateStr); let total = 0;
        accounts.forEach(a => {
            if (!a || (a.type !== 'Asset' && a.type !== 'Liability')) return;
            const bal = reportSignedBalance(a, raw.get(a.id) || 0) * ((rates && rates[a.currency || 'TWD']) || 1);
            total += a.type === 'Asset' ? bal : -bal;
        });
        return total;
    };
    // 期末淨資產用市值口徑；期間變化用帳面口徑，避免把目前持股市值倒灌到期初。
    const netWorthStart = bookNetWorth(iso(priorEnd));
    const netWorthBookEnd = bookNetWorth(endDate);
    const oneOff = current.largest && current.expense > 0 && current.largest.amount >= 10000 && current.largest.amount / current.expense >= 0.3
        ? current.largest : null;
    const archived = transactions.some(tx => tx && tx.is_rollover_opening && tx.rollover_cutoff && tx.rollover_cutoff >= iso(priorStart));
    return {
        startDate, endDate, priorStart: iso(priorStart), priorEnd: iso(priorEnd), days, months,
        income: current.income, expense: current.expense, net: current.net,
        savingsRate: current.income > 0 ? Math.round(current.net / current.income * 1000) / 10 : null,
        priorIncome: prior.income, priorExpense: prior.expense, priorNet: prior.net,
        expenseChange: current.expense - prior.expense, netChange: current.net - prior.net,
        txCount: current.count, insufficient: current.count < 3 || (current.income === 0 && current.expense === 0),
        topCategories: topCategories.slice(0, 5), biggestIncrease, oneOff, archived,
        budget: { limit: budgetLimit, spent: budgetSpent, remaining: budgetLimit - budgetSpent,
            pct: budgetLimit > 0 ? Math.round(budgetSpent / budgetLimit * 100) : null, overBudget },
        goals, avgMonthlyNet, upcomingDues: Number(opts.upcomingDues) || 0,
        dividends: current.dividends, netWorthStart, netWorthEnd, netWorthChange: netWorthBookEnd - netWorthStart
    };
};
