#include "bound_io.hpp"

int index_for(const vector<int>& values, int target) {
    int lo = 0, hi = static_cast<int>(values.size()) - 1;
    while (lo < hi) {
        int mid = lo + (hi - lo) / 2;
        if (values[mid] < target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}
