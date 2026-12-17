#include "window_io.hpp"

long long best(vector<Window> windows) {
    std::stable_sort(windows.begin(), windows.end(), [](Window a, Window b) {
        if (a.end == b.end) return a.weight > b.weight;
        return a.end < b.end;
    });
    int free_at = 0;
    long long weight = 0;
    for (Window w : windows) {
        if (w.begin >= free_at) {
            free_at = w.end;
            weight += w.weight;
        }
    }
    return weight;
}
