#include "bound_io.hpp"

int index_for(const vector<int>& values, int target) {
    int count = 0;
    for (int value : values) count += value < target;
    return count;
}
