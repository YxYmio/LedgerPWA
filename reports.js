const calculateBalanceAsOf = (accounts, transactions, accId, dateStr) => {
    let b = 0;
    (transactions || []).forEach(tx => {
        if (!tx || tx.date > dateStr) return;
        if (tx.debits) tx.debits.forEach(d => { if (d && d.account_id===accId) b += (Number(d.amount)||0); });
        if (tx.credits) tx.credits.forEach(c => { if (c && c.account_id===accId) b -= (Number(c.amount)||0); });
    });
    let a = (accounts || []).find(ac => ac && ac.id === accId);
    if (a && (a.type==='Asset' || a.type==='Expense')) return b;
    return -b;
};

const calculateBalanceSheet = (accounts, transactions, investments, dateRates, endDate) => {
    let ed = endDate || '9999-12-31';
    let curAssts = [], nonCurAssts = [], liabs = [];
    let tAssets = 0, tLiab = 0, initEq = 0, retainedEarn = 0;
    
    (accounts || []).forEach(a => {
        if(!a) return;
        let rawBal = calculateBalanceAsOf(accounts, transactions, a.id, ed);
        let bal = (a.type === 'Asset' || a.type === 'Liability')
            ? rawBal * ((dateRates && dateRates[a.currency || 'TWD']) || 1)
            : rawBal;
        if (a.type === 'Asset') {
            if (['1103','1201','1201-DEP'].includes(a.id)) {
            } else {
                if(bal !== 0) curAssts.push({ name: a.name, amount: bal });
                tAssets += bal;
            }
        } else if (a.type === 'Liability') {
            if(bal !== 0) liabs.push({ name: a.name, amount: bal });
            tLiab += bal;
        } else if (a.id === '3101') {
            initEq = bal;
        } else if (a.type === 'Income') {
            retainedEarn += bal;
        } else if (a.type === 'Expense') {
            retainedEarn -= bal;
        }
    });
    
    let invBal = 0;
    (investments||[]).forEach(i => {
        if(i) {
            let rate = dateRates[i.currency||'TWD'] || 1;
            invBal += (Number(i.shares)||0) * (Number(i.last_price)||0) * rate;
        }
    });
    if(invBal !== 0) { 
        nonCurAssts.push({ name: '投資組合現值', amount: invBal }); 
        tAssets += invBal; 
        retainedEarn += invBal - calculateBalanceAsOf(accounts, transactions, '1103', ed); 
    }
    
    let faNet = calculateBalanceAsOf(accounts, transactions, '1201', ed) - Math.abs(calculateBalanceAsOf(accounts, transactions, '1201-DEP', ed));
    if(faNet !== 0) { nonCurAssts.push({ name: '固定資產淨值', amount: faNet }); tAssets += faNet; }
    // 外幣資產／負債以期末匯率重估，損益與期初權益為 TWD；
    // 差額即未實現匯兌／估值損益，計入保留盈餘使資產負債表平衡。
    let fxGainLoss = tAssets - tLiab - initEq - retainedEarn;
    if (Math.abs(fxGainLoss) < 0.005) fxGainLoss = 0;
    retainedEarn += fxGainLoss;

    return { 
        currentAssetsList: curAssts, nonCurrentAssetsList: nonCurAssts, liabList: liabs, 
        currentAssets: curAssts.reduce((s,x)=>s+(x&&x.amount?x.amount:0),0), 
        nonCurrentAssets: nonCurAssts.reduce((s,x)=>s+(x&&x.amount?x.amount:0),0), 
        totalAssets: tAssets, totalLiab: tLiab, initialEquity: initEq,
        retainedEarnings: retainedEarn, totalEquity: initEq + retainedEarn, fxGainLoss: fxGainLoss 
    };
};

const calculateIncomeStatement = (accounts, transactions, startDate, endDate) => {
    let sd = startDate || '0000-00-00';
    let ed = endDate || '9999-12-31';
    let rev = {}, exp = {};
    
    const txById = {};
    (transactions || []).forEach(tx => { if (tx && tx.id) txById[tx.id] = tx; });
    (transactions || []).forEach(tx => {
        if (!tx || tx.date < sd || tx.date > ed || tx.is_refunded) return;
        // 全額退款原明細已排除，退款沖銷同步排除；部分退款保留沖銷，與 dashboard／預算口徑一致。
        if (tx.is_refund && tx.ref_tx_id && (!txById[tx.ref_tx_id] || txById[tx.ref_tx_id].is_refunded)) return;
        (tx.credits||[]).forEach(c => {
            let a = accounts.find(ac=>ac && ac.id===c.account_id);
            if (a && a.type === 'Income') rev[a.name] = (rev[a.name]||0) + Number(c.amount);
            if (a && a.type === 'Expense') exp[a.name] = (exp[a.name]||0) - Number(c.amount);
        });
        (tx.debits||[]).forEach(d => {
            let a = accounts.find(ac=>ac && ac.id===d.account_id);
            if (a && a.type === 'Income') rev[a.name] = (rev[a.name]||0) - Number(d.amount);
            if (a && a.type === 'Expense') exp[a.name] = (exp[a.name]||0) + Number(d.amount);
        });
    });
    let totalRev = Object.values(rev).reduce((a,b)=>a+b,0);
    let totalExp = Object.values(exp).reduce((a,b)=>a+b,0);
    return { rev, exp, totalRev, totalExp, net: totalRev - totalExp };
};

const calculateCashFlow = (accounts, transactions, startDate, endDate, dateRates) => {
    let sd = startDate || '0000-00-00';
    let ed = endDate || '9999-12-31';
    let op = 0, inv = 0, fin = 0;

    const isCashAcc = (id) => {
        let a = accounts.find(ac=>ac && ac.id===id);
        return a && a.type === 'Asset' && !a.is_contra && !['1103','1201','1104'].includes(a.id);
    };

    let startCash = 0, endCash = 0;
    let sdObj = new Date(sd); sdObj.setDate(sdObj.getDate() - 1);
    let prevD = sdObj.toISOString().split('T')[0];
    
    (accounts||[]).forEach(a => {
        if(a && isCashAcc(a.id)) {
            let rate = (dateRates && dateRates[a.currency || 'TWD']) || 1;
            startCash += calculateBalanceAsOf(accounts, transactions, a.id, prevD) * rate;
            endCash += calculateBalanceAsOf(accounts, transactions, a.id, ed) * rate;
        }
    });

    (transactions || []).forEach(tx => {
        if (!tx || tx.date < sd || tx.date > ed) return;
        
        let cashChange = 0;
        let nonCashTypes = new Set();
        
        (tx.debits||[]).forEach(d => {
            if (isCashAcc(d.account_id)) { let ca = accounts.find(ac=>ac && ac.id===d.account_id); cashChange += Number(d.amount) * ((dateRates && dateRates[(ca && ca.currency) || 'TWD']) || 1); }
            else { let a = accounts.find(ac=>ac && ac.id===d.account_id); if (a) nonCashTypes.add(a.type + '|' + a.id); }
        });
        (tx.credits||[]).forEach(c => {
            if (isCashAcc(c.account_id)) { let ca = accounts.find(ac=>ac && ac.id===c.account_id); cashChange -= Number(c.amount) * ((dateRates && dateRates[(ca && ca.currency) || 'TWD']) || 1); }
            else { let a = accounts.find(ac=>ac && ac.id===c.account_id); if (a) nonCashTypes.add(a.type + '|' + a.id); }
        });

        if (cashChange !== 0) {
            // 逐分錄分配：貸款本金屬融資、利息屬營業；信用卡繳款是清償營業支出。
            let allocated = 0;
            const classify = (entry, sign) => {
                let a = accounts.find(ac=>ac && ac.id===entry.account_id);
                if (!a || isCashAcc(entry.account_id)) return;
                let rate = (a.type === 'Asset' || a.type === 'Liability') ? ((dateRates && dateRates[a.currency || 'TWD']) || 1) : 1;
                let cashPart = -sign * (Number(entry.amount) || 0) * rate;
                let isCard = a.type === 'Liability' && (a.billing_day || /信用卡|卡費/.test(a.name || ''));
                if (['1103','1201','1201-DEP','4201','4202'].includes(a.id) || (a.type === 'Asset' && a.id !== '1104')) inv += cashPart;
                else if (a.type === 'Equity' || (a.type === 'Liability' && !isCard)) fin += cashPart;
                else op += cashPart;
                allocated += cashPart;
            };
            (tx.debits||[]).forEach(d => classify(d, 1));
            (tx.credits||[]).forEach(c => classify(c, -1));
            let residual = cashChange - allocated;
            if (Math.abs(residual) >= 0.005) op += residual;
        }
    });
    return { op, inv, fin, net: op + inv + fin, startCash, endCash };
};