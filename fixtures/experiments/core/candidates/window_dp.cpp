#include "window_io.hpp"

long long best(vector<Window> windows) {
    std::sort(windows.begin(), windows.end(), [](Window a, Window b) {
        return a.end < b.end;
    });
    vector<int> ends;
    vector<long long> dp(1, 0);
    for (Window w : windows) {
        auto compatible = std::upper_bound(ends.begin(), ends.end(), w.begin);
        auto take = dp[compatible - ends.begin()] + w.weight;
        dp.push_back(std::max(take, dp.back()));
        ends.push_back(w.end);
    }
    return dp.back();
}
