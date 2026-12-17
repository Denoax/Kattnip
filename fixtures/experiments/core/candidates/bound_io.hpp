#pragma once
#include <iostream>
#include <vector>
using std::vector;
int index_for(const vector<int>& values, int target);
int main() {
    int n, target;
    while (std::cin >> n >> target) {
        vector<int> values(n);
        for (int& value : values) std::cin >> value;
        std::cout << index_for(values, target) << '\n';
    }
}
