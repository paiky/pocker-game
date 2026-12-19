// utils/settle.js
// 最小转账算法（贪心净额抵消法）
// 思路：将所有人按净盈亏排序，最大债主与最大债务人配对，反复消除，直到全部清零。

/**
 * @param {Array<{nickname: string, score: number}>} players
 * @returns {Array<{from: string, to: string, amount: number}>}
 */
function calcMinTransfers(players) {
    // 过滤 score=0 的人（没有债务）
    const nonZero = players
        .filter(p => (p.score || 0) !== 0)
        .map(p => ({ nickname: p.nickname, balance: p.score || 0 }));

    const results = [];

    // 分别建立 债主（balance>0）和 债务人（balance<0）两个堆
    const creditors = nonZero.filter(p => p.balance > 0).sort((a, b) => b.balance - a.balance);
    const debtors = nonZero.filter(p => p.balance < 0).sort((a, b) => a.balance - b.balance);

    let ci = 0, di = 0;

    while (ci < creditors.length && di < debtors.length) {
        const creditor = creditors[ci];
        const debtor = debtors[di];

        const amount = Math.min(creditor.balance, -debtor.balance);
        if (amount > 0) {
            results.push({
                from: debtor.nickname,
                to: creditor.nickname,
                amount,
            });
        }

        creditor.balance -= amount;
        debtor.balance += amount;

        if (Math.abs(creditor.balance) < 0.01) ci++;
        if (Math.abs(debtor.balance) < 0.01) di++;
    }

    return results;
}

module.exports = { calcMinTransfers };
