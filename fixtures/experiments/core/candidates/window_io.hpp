#pragma once
#include <algorithm>
#include <iostream>
#include <vector>
using std::vector;
struct Window { int begin, end, weight; };
long long best(vector<Window> windows);
int main() {
    int n;
    while (std::cin >> n) {
        vector<Window> windows(n);
        for (Window& window : windows)
            std::cin >> window.begin >> window.end >> window.weight;
        std::cout << best(windows) << '\n';
    }
}
